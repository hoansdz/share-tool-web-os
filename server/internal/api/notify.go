package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"webos-autolang-scheduler/internal/notify"
)

const maxNotifyRequestBytes = 16 * 1024

func notifyHTTPStatus(code string) int {
	switch code {
	case notify.CodeUnavailable:
		return http.StatusServiceUnavailable
	case notify.CodeInvalid, notify.CodeNoDevice:
		return http.StatusBadRequest
	case notify.CodeDeviceLimit, notify.CodeConflict:
		return http.StatusConflict
	case notify.CodeLimit:
		return http.StatusTooManyRequests
	case notify.CodeNotFound:
		return http.StatusNotFound
	default:
		return http.StatusServiceUnavailable
	}
}

func writeNotifyErr(w http.ResponseWriter, err error) {
	var nErr *notify.Error
	if errors.As(err, &nErr) {
		writeErr(w, notifyHTTPStatus(nErr.Code), nErr.Error())
		return
	}
	writeErr(w, http.StatusServiceUnavailable, notify.CodeUnavailable+": Dịch vụ thông báo tạm thời không khả dụng")
}

func (s *Server) handleNotifyConfig(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Notify == nil || !s.Notify.Configured() {
		writeErr(w, http.StatusServiceUnavailable, notify.CodeUnavailable+": Dịch vụ thông báo chưa sẵn sàng")
		return
	}
	cfg, err := s.Notify.Config(r.Context(), ownerID)
	if err != nil {
		writeNotifyErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) handleNotifySubscribe(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Notify == nil || !s.Notify.Configured() {
		writeErr(w, http.StatusServiceUnavailable, notify.CodeUnavailable+": Dịch vụ thông báo chưa sẵn sàng")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxNotifyRequestBytes)
	var body notify.SubscribeInput
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, notify.CodeInvalid+": Nội dung JSON không hợp lệ")
		return
	}
	dev, err := s.Notify.Subscribe(r.Context(), ownerID, body)
	if err != nil {
		writeNotifyErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"device": dev})
}

func (s *Server) handleNotifyUnsubscribe(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Notify == nil || !s.Notify.Configured() {
		writeErr(w, http.StatusServiceUnavailable, notify.CodeUnavailable+": Dịch vụ thông báo chưa sẵn sàng")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxNotifyRequestBytes)
	var body struct {
		ID       string `json:"id"`
		Endpoint string `json:"endpoint"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, notify.CodeInvalid+": Nội dung JSON không hợp lệ")
		return
	}
	if err := s.Notify.Unsubscribe(r.Context(), ownerID, body.ID, body.Endpoint); err != nil {
		writeNotifyErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleNotifyTest(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Notify == nil || !s.Notify.Configured() {
		writeErr(w, http.StatusServiceUnavailable, notify.CodeUnavailable+": Dịch vụ thông báo chưa sẵn sàng")
		return
	}
	queued, err := s.Notify.SendTest(r.Context(), ownerID)
	if err != nil {
		writeNotifyErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"queued": queued})
}

func (s *Server) handleNotifyInbox(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Notify == nil || !s.Notify.Configured() {
		writeErr(w, http.StatusServiceUnavailable, notify.CodeUnavailable+": Dịch vụ thông báo chưa sẵn sàng")
		return
	}
	limit := notify.DefaultInboxLimit
	if raw := r.URL.Query().Get("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed <= 0 {
			writeErr(w, http.StatusBadRequest, notify.CodeInvalid+": Tham số limit không hợp lệ")
			return
		}
		limit = parsed
	}
	items, err := s.Notify.Inbox(r.Context(), ownerID, limit)
	if err != nil {
		writeNotifyErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleNotifyRead(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Notify == nil || !s.Notify.Configured() {
		writeErr(w, http.StatusServiceUnavailable, notify.CodeUnavailable+": Dịch vụ thông báo chưa sẵn sàng")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxNotifyRequestBytes)
	var body struct {
		IDs []string `json:"ids"`
		All bool     `json:"all"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, notify.CodeInvalid+": Nội dung JSON không hợp lệ")
		return
	}
	if err := s.Notify.MarkRead(r.Context(), ownerID, body.IDs, body.All); err != nil {
		writeNotifyErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleNotifyClear(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Notify == nil || !s.Notify.Configured() {
		writeErr(w, http.StatusServiceUnavailable, notify.CodeUnavailable+": Dịch vụ thông báo chưa sẵn sàng")
		return
	}
	if err := s.Notify.Clear(r.Context(), ownerID); err != nil {
		writeNotifyErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
