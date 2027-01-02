package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"webos-autolang-scheduler/internal/cron"
	"webos-autolang-scheduler/internal/store"
)

// ExportStore keeps the public links of schedules whose manifest declares export.
type ExportStore interface {
	EnsureExportSchema(ctx context.Context) error
	ListExports(ctx context.Context, ownerID, projectID string) ([]store.ScheduleExport, error)
	EnableExport(ctx context.Context, ownerID, projectID, scriptName string) (*store.ScheduleExport, error)
	DisableExport(ctx context.Context, ownerID, projectID, scriptName string) (*store.ScheduleExport, error)
	RotateExportKey(ctx context.Context, ownerID, projectID, scriptName string) (*store.ScheduleExport, error)
	FindExport(ctx context.Context, publicID string) (*store.ScheduleExport, error)
	RecordExportCall(ctx context.Context, publicID, errMsg string, now time.Time) error
}

const (
	publicPathPrefix       = "/v1/public/"
	maxPublicCallBodyBytes = 256 * 1024
	maxExportBodyBytes     = 16 * 1024
)

type exportGate struct {
	store     ExportStore
	publicURL string
	// slots bounds the outside calls running at once, so they cannot take every worker.
	slots       chan struct{}
	slotWait    time.Duration
	callTimeout time.Duration
	limiter     minuteLimiter
}

// EnableExports turns on the link routes. maxConcurrent is the number of outside calls
// that may run at once across all links.
func (s *Server) EnableExports(st ExportStore, maxConcurrent int) {
	publicURL := strings.TrimSpace(os.Getenv("SCHEDULER_PUBLIC_URL"))
	if publicURL == "" {
		publicURL = strings.TrimSpace(os.Getenv("RENDER_EXTERNAL_URL"))
	}
	s.exports = &exportGate{
		store:       st,
		publicURL:   strings.TrimRight(publicURL, "/"),
		slots:       make(chan struct{}, max(1, maxConcurrent)),
		slotWait:    5 * time.Second,
		callTimeout: 30 * time.Second,
	}
}

// minuteLimiter counts calls per link in one-minute windows.
type minuteLimiter struct {
	mu      sync.Mutex
	windows map[string]*minuteWindow
}

type minuteWindow struct {
	start time.Time
	count int
}

// allow reports whether another call fits, and otherwise how long until the next window.
func (l *minuteLimiter) allow(id string, limit int, now time.Time) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.windows == nil {
		l.windows = map[string]*minuteWindow{}
	}
	w := l.windows[id]
	if w == nil || now.Sub(w.start) >= time.Minute {
		if len(l.windows) >= 1000 {
			for k, old := range l.windows {
				if now.Sub(old.start) >= time.Minute {
					delete(l.windows, k)
				}
			}
		}
		w = &minuteWindow{start: now}
		l.windows[id] = w
	}
	if w.count >= limit {
		return false, w.start.Add(time.Minute).Sub(now)
	}
	w.count++
	return true, 0
}

type exportView struct {
	store.ScheduleExport
	URL string `json:"url,omitempty"`
}

func (s *Server) exportView(r *http.Request, e store.ScheduleExport) exportView {
	v := exportView{ScheduleExport: e}
	if e.PublicID == "" {
		return v
	}
	base := s.exports.publicURL
	if base == "" {
		scheme := "http"
		if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
			scheme = "https"
		}
		base = scheme + "://" + r.Host
	}
	v.URL = base + publicPathPrefix + e.PublicID
	return v
}

func (s *Server) exportsReady(w http.ResponseWriter) bool {
	if s.exports == nil {
		writeErr(w, http.StatusServiceUnavailable, "Chức năng mở API chưa sẵn sàng")
		return false
	}
	return true
}

func (s *Server) handleListExports(w http.ResponseWriter, r *http.Request, ownerID string) {
	if !s.exportsReady(w) {
		return
	}
	list, err := s.exports.store.ListExports(r.Context(), ownerID, strings.TrimSpace(r.URL.Query().Get("projectId")))
	if err != nil {
		log.Printf("[exports] list failed: %v", err)
		writeErr(w, http.StatusInternalServerError, "Không đọc được danh sách API")
		return
	}
	out := make([]exportView, 0, len(list))
	for _, e := range list {
		out = append(out, s.exportView(r, e))
	}
	writeJSON(w, http.StatusOK, out)
}

type exportChange func(ctx context.Context, ownerID, projectID, scriptName string) (*store.ScheduleExport, error)

// handleChangeExport serves enable, disable and rotate, which differ only in the store call.
func (s *Server) handleChangeExport(pick func(ExportStore) exportChange) func(http.ResponseWriter, *http.Request, string) {
	return func(w http.ResponseWriter, r *http.Request, ownerID string) {
		if !s.exportsReady(w) {
			return
		}
		var body struct {
			ProjectID string `json:"projectId"`
			Schedule  string `json:"schedule"`
		}
		if !decodeJSONBody(w, r, maxExportBodyBytes, &body, "Nội dung yêu cầu vượt quá 16 KB") {
			return
		}
		body.ProjectID = strings.TrimSpace(body.ProjectID)
		body.Schedule = strings.TrimSpace(body.Schedule)
		if body.ProjectID == "" || body.Schedule == "" {
			writeErr(w, http.StatusBadRequest, "Thiếu projectId hoặc schedule")
			return
		}
		e, err := pick(s.exports.store)(r.Context(), ownerID, body.ProjectID, body.Schedule)
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeErr(w, http.StatusNotFound, err.Error())
		case err != nil:
			log.Printf("[exports] change failed: %v", err)
			writeErr(w, http.StatusInternalServerError, "Không lưu được thay đổi")
		default:
			writeJSON(w, http.StatusOK, s.exportView(r, *e))
		}
	}
}

func writePublicErr(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"code": code, "error": message})
}

// handlePublicCall runs an exported schedule for a caller outside WebOS. Responses never
// carry internal ids or the script's own error text; the owner sees those in the link's stats.
func (s *Server) handlePublicCall(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	gate := s.exports
	if gate == nil {
		writePublicErr(w, http.StatusServiceUnavailable, "UNAVAILABLE", "API chưa sẵn sàng")
		return
	}
	e, err := gate.store.FindExport(r.Context(), r.PathValue("id"))
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		log.Printf("[exports] lookup failed: %v", err)
		writePublicErr(w, http.StatusServiceUnavailable, "UNAVAILABLE", "API tạm thời không dùng được")
		return
	}
	key := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	// One answer for a wrong link and a wrong key, so callers cannot probe for links.
	if e == nil || key == "" || subtle.ConstantTimeCompare([]byte(key), []byte(e.Key)) != 1 {
		writePublicErr(w, http.StatusUnauthorized, "INVALID_KEY", "Link hoặc khóa không đúng")
		return
	}
	if e.State != store.ExportStateOpen {
		writePublicErr(w, http.StatusForbidden, "API_OFF", "API này đã tắt")
		return
	}
	if ok, wait := gate.limiter.allow(e.PublicID, e.RateLimitPerMinute, time.Now()); !ok {
		setRetryAfter(w, wait)
		writePublicErr(w, http.StatusTooManyRequests, "RATE_LIMITED", "Gọi quá nhanh, hãy thử lại sau")
		return
	}

	record := func(errMsg string) {
		// The caller may be gone already; the count must still be saved.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
		defer cancel()
		if err := gate.store.RecordExportCall(ctx, e.PublicID, errMsg, time.Now().UTC()); err != nil {
			log.Printf("[exports] record failed: %v", err)
		}
	}
	fail := func(status int, code, message, ownerDetail string) {
		record(ownerDetail)
		writePublicErr(w, status, code, message)
	}

	input := map[string]any{}
	if code, msg := readPublicInput(w, r, &input); code != 0 {
		name := "INVALID_INPUT"
		if code == http.StatusRequestEntityTooLarge {
			name = "TOO_LARGE"
		}
		fail(code, name, msg, msg)
		return
	}

	slotTimer := time.NewTimer(gate.slotWait)
	defer slotTimer.Stop()
	select {
	case gate.slots <- struct{}{}:
		defer func() { <-gate.slots }()
	case <-slotTimer.C:
		setRetryAfter(w, gate.slotWait)
		fail(http.StatusServiceUnavailable, "BUSY", "Máy chủ đang bận, hãy thử lại sau", "Máy chủ đang bận")
		return
	case <-r.Context().Done():
		return
	}

	s.runPublicCall(w, r, e, input, record, fail)
}

func (s *Server) runPublicCall(
	w http.ResponseWriter, r *http.Request, e *store.ScheduleExport, input map[string]any,
	record func(string), fail func(status int, code, message, ownerDetail string),
) {
	suffix := make([]byte, 16)
	if _, err := rand.Read(suffix); err != nil {
		fail(http.StatusServiceUnavailable, "UNAVAILABLE", "API tạm thời không dùng được", err.Error())
		return
	}
	watch := s.watchRuns(e.OwnerID)
	defer watch.stop()
	autoDelete := true
	started, err := s.Store.Execute(store.ExecuteInput{
		OwnerID: e.OwnerID, ProjectID: e.ProjectID, ScriptName: e.ScriptName,
		Operation: "start", TaskName: store.ExportTaskPrefix + hex.EncodeToString(suffix),
		AutoDelete: &autoDelete, Input: input,
		Trigger: &cron.TriggerSpec{Type: "immediate"},
	})
	switch {
	case errors.Is(err, store.ErrInvalidInput):
		// Names the field that does not match the manifest, which the caller needs to fix it.
		fail(http.StatusBadRequest, "INVALID_INPUT", err.Error(), err.Error())
		return
	case errors.Is(err, store.ErrConflict):
		setRetryAfter(w, 5*time.Second)
		fail(http.StatusServiceUnavailable, "BUSY", "Máy chủ đang bận, hãy thử lại sau", err.Error())
		return
	case err != nil:
		log.Printf("[exports] start failed: %v", err)
		fail(http.StatusServiceUnavailable, "UNAVAILABLE", "API tạm thời không dùng được", err.Error())
		return
	}

	s.wakeWorkers()
	run, err := watch.wait(r.Context(), started.RunID, s.exports.callTimeout)
	switch {
	case errors.Is(err, errRunWaitTimeout):
		s.Store.CancelTask(e.OwnerID, started.TaskID)
		fail(http.StatusGatewayTimeout, "TIMEOUT", "Xử lý quá lâu, hãy thử lại sau", "Quá thời gian chờ của API")
	case err != nil:
		s.Store.CancelTask(e.OwnerID, started.TaskID)
		record("Bên gọi ngắt kết nối trước khi có kết quả")
	case run.Status == store.StatusCompleted:
		out, _, _ := s.Store.GetRunValidOutput(e.OwnerID, run.ID, time.Now().UTC())
		sendJSONNow(w, map[string]any{"output": out})
		// The caller has its answer, so the clean-up no longer adds to its wait. Keeping the
		// finished run would fill the owner's storage.
		s.Store.DeleteTask(e.OwnerID, started.TaskID)
		record("")
	default:
		// The failed run stays for a few minutes so the owner can read its log.
		detail := run.Error
		if detail == "" {
			detail = string(run.Status)
		}
		fail(http.StatusUnprocessableEntity, "RUN_FAILED", "Xử lý yêu cầu thất bại", detail)
	}
}

// sendJSONNow sends the whole answer before the handler returns. The length header is what
// tells the caller that nothing more follows.
func sendJSONNow(w http.ResponseWriter, data any) {
	raw, err := json.Marshal(data)
	if err != nil {
		writePublicErr(w, http.StatusInternalServerError, "UNAVAILABLE", "API tạm thời không dùng được")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(raw)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
	_ = http.NewResponseController(w).Flush()
}

func setRetryAfter(w http.ResponseWriter, wait time.Duration) {
	seconds := int((wait + time.Second - 1) / time.Second)
	w.Header().Set("Retry-After", strconv.Itoa(max(1, seconds)))
}

// readPublicInput reads the JSON object sent by the caller. An empty body means no input.
// It returns status 0 when the input is usable.
func readPublicInput(w http.ResponseWriter, r *http.Request, dst *map[string]any) (int, string) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxPublicCallBodyBytes))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			return http.StatusRequestEntityTooLarge, "Dữ liệu gửi lên vượt quá 256 KB"
		}
		return http.StatusBadRequest, "Không đọc được dữ liệu gửi lên"
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return 0, ""
	}
	if err := json.Unmarshal(raw, dst); err != nil || *dst == nil {
		return http.StatusBadRequest, "Dữ liệu gửi lên phải là một đối tượng JSON"
	}
	return 0, ""
}
