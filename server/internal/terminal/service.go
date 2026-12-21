package terminal

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"webos-autolang-scheduler/internal/container"
)

const OwnerID = "a41439fe-3096-402b-873b-6c577daf454c"

type Runtime interface {
	EnsureRunning(context.Context, string, string) (container.Info, error)
	ExecTTY(context.Context, container.ExecSpec) (container.Process, error)
}

// Service exposes REST and WebSocket endpoints for the WebOS Native Linux Terminal.
type Service struct {
	auth       *Authenticator
	sessions   *SessionManager
	containers Runtime
	mux        *http.ServeMux
}

// NewService wires up authentication, session management, and container execution.
func NewService(auth *Authenticator, sessions *SessionManager, containers Runtime) *Service {
	s := &Service{
		auth:       auth,
		sessions:   sessions,
		containers: containers,
		mux:        http.NewServeMux(),
	}
	s.routes()
	return s
}

func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if err := s.auth.CheckOrigin(r); err == nil {
		if origin := r.Header.Get("Origin"); origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		}
	}
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	s.mux.ServeHTTP(w, r)
}

func (s *Service) routes() {
	s.mux.HandleFunc("GET /health", s.handleHealth)
	s.mux.HandleFunc("POST /v1/terminal/sessions", s.handleCreateSession)
	s.mux.HandleFunc("GET /v1/terminal/sessions", s.handleListSessions)
	s.mux.HandleFunc("POST /v1/terminal/sessions/revoke-all", s.handleRevokeAll)
	s.mux.HandleFunc("GET /v1/terminal/sessions/{id}", s.handleGetSession)
	s.mux.HandleFunc("DELETE /v1/terminal/sessions/{id}", s.handleDeleteSession)
	s.mux.HandleFunc("POST /v1/terminal/sessions/{id}/attach", s.handleAttachSession)
	s.mux.HandleFunc("POST /v1/terminal/sessions/{id}/detach", s.handleDetachSession)
	s.mux.HandleFunc("GET /v1/terminal/sessions/{id}/ws", s.handleWS)
	s.mux.HandleFunc("GET /v1/terminal/workspace/scan", s.handleWorkspaceScan)
	s.mux.HandleFunc("GET /v1/terminal/workspace/file", s.handleWorkspaceReadFile)
	s.mux.HandleFunc("PUT /v1/terminal/workspace/file", s.handleWorkspaceWriteFile)
	s.mux.HandleFunc("DELETE /v1/terminal/workspace/file", s.handleWorkspaceDeleteFile)
	s.mux.HandleFunc("POST /v1/terminal/workspace/mkdir", s.handleWorkspaceMkdir)
	s.mux.HandleFunc("POST /v1/terminal/workspace/rename", s.handleWorkspaceRename)
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func (s *Service) requireAuth(w http.ResponseWriter, r *http.Request) (Claims, bool) {
	if err := s.auth.CheckOrigin(r); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin not allowed"})
		return Claims{}, false
	}
	claims, err := s.auth.AuthenticateRequest(r)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return Claims{}, false
	}
	if claims.UserID != OwnerID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "owner access required"})
		return Claims{}, false
	}
	return claims, true
}

func (s *Service) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"service": "webos-terminal",
		"time":    time.Now().UTC().Format(time.RFC3339),
	})
}

type createSessionRequest struct {
	Title string `json:"title"`
	Cwd   string `json:"cwd"`
	Cols  int    `json:"cols"`
	Rows  int    `json:"rows"`
}

func (s *Service) handleCreateSession(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	var req createSessionRequest
	if r.Body != nil {
		_ = json.NewDecoder(io.LimitReader(r.Body, 8192)).Decode(&req)
	}
	if req.Cwd != "" && !strings.HasPrefix(req.Cwd, "/home/webos") {
		req.Cwd = "/home/webos"
	}
	sess, err := s.sessions.Create(claims.UserID, container.SanitizeDisplayUser(claims.DisplayUser), req.Title, req.Cwd, req.Cols, req.Rows)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, ErrSessionLimit) {
			status = http.StatusTooManyRequests
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, sess.Snapshot())
}

func (s *Service) handleListSessions(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	list := s.sessions.ListOwned(claims.UserID)
	if list == nil {
		list = []SessionSnapshot{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"sessions": list})
}

func (s *Service) handleGetSession(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	sess, err := s.sessions.GetOwned(claims.UserID, id)
	if err != nil {
		status := http.StatusNotFound
		if errors.Is(err, ErrForbidden) {
			status = http.StatusForbidden
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, sess.Snapshot())
}

func (s *Service) handleDeleteSession(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if err := s.sessions.Delete(claims.UserID, id); err != nil {
		status := http.StatusNotFound
		if errors.Is(err, ErrForbidden) {
			status = http.StatusForbidden
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "id": id})
}

func (s *Service) handleAttachSession(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	sess, err := s.sessions.GetOwned(claims.UserID, id)
	if err != nil {
		status := http.StatusNotFound
		if errors.Is(err, ErrForbidden) {
			status = http.StatusForbidden
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"session": sess.Snapshot(),
		"wsPath":  "/v1/terminal/sessions/" + id + "/ws",
	})
}

func (s *Service) handleDetachSession(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	sess, err := s.sessions.GetOwned(claims.UserID, id)
	if err != nil {
		status := http.StatusNotFound
		if errors.Is(err, ErrForbidden) {
			status = http.StatusForbidden
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	sess.Detach()
	writeJSON(w, http.StatusOK, sess.Snapshot())
}

func (s *Service) handleRevokeAll(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	count := s.sessions.RevokeUserSessions(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]any{"revoked": count})
}

func (s *Service) handleWS(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	sess, err := s.sessions.GetOwned(claims.UserID, id)
	if err != nil {
		status := http.StatusNotFound
		if errors.Is(err, ErrForbidden) {
			status = http.StatusForbidden
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}

	ws, err := UpgradeWebSocket(w, r)
	if err != nil {
		return
	}
	defer ws.Close()

	sendCtrl := func(msg ControlMessage) {
		if data, mErr := json.Marshal(msg); mErr == nil {
			_ = ws.WriteText(data)
		}
	}

	if s.containers == nil {
		sendCtrl(ControlMessage{Type: ControlError, Message: "container manager unavailable"})
		return
	}

	if _, err := s.containers.EnsureRunning(r.Context(), claims.UserID, claims.DisplayUser); err != nil {
		sendCtrl(ControlMessage{Type: ControlError, Message: err.Error()})
		return
	}
	// Each session has one PTY reader, even when its browser tab is detached.
	sess.streamMu.Lock()
	sess.mu.Lock()
	if sess.state == SessionClosed || sess.state == SessionExited {
		sess.mu.Unlock()
		sess.streamMu.Unlock()
		sendCtrl(ControlMessage{Type: ControlError, Message: "session ended"})
		return
	}
	proc := sess.proc
	if proc == nil {
		proc, err = s.containers.ExecTTY(context.Background(), container.ExecSpec{
			UserID: claims.UserID, DisplayUser: claims.DisplayUser, SessionID: sess.id, Cwd: sess.cwd, Cols: sess.cols, Rows: sess.rows,
		})
		if err != nil {
			sess.mu.Unlock()
			sess.streamMu.Unlock()
			sendCtrl(ControlMessage{Type: ControlError, Message: err.Error()})
			return
		}
		sess.proc = proc
		go sess.forwardOutput(proc)
	}
	sess.state = SessionAttached
	sess.lastSeenAt = time.Now().UTC()
	sess.mu.Unlock()
	if sess.viewer != nil {
		_ = sess.viewer.conn.Close()
	}
	sess.viewer = ws
	sendCtrl(ControlMessage{Type: ControlStatus, Status: "connected"})
	if replay := sess.replay.Snapshot(); len(replay) > 0 {
		_ = ws.WriteBinary(replay)
	}
	sess.streamMu.Unlock()
	defer func() {
		sess.streamMu.Lock()
		if sess.viewer == ws {
			sess.viewer = nil
			sess.Detach()
		}
		sess.streamMu.Unlock()
	}()
	// Stream WebSocket -> PTY stdin / control messages
	for {
		opcode, payload, rErr := ws.ReadFrame(64 * 1024)
		if rErr != nil {
			break
		}
		switch opcode {
		case OpcodeBinary:
			if _, wErr := proc.Write(payload); wErr != nil {
				return
			}
		case OpcodeText:
			var ctrl ControlMessage
			if json.Unmarshal(payload, &ctrl) != nil {
				continue
			}
			switch ctrl.Type {
			case ControlResize:
				_ = sess.Resize(ctrl.Cols, ctrl.Rows)
			case ControlPing:
				sendCtrl(ControlMessage{Type: ControlPong})
			}
		case OpcodePing:
			_ = ws.WritePong(payload)
		case OpcodeClose:
			return
		}
	}
}

func (sess *Session) forwardOutput(proc container.Process) {
	defer proc.Close()
	buf := make([]byte, 8192)
	for {
		n, err := proc.Read(buf)
		if n > 0 {
			sess.streamMu.Lock()
			_, _ = sess.replay.Write(buf[:n])
			if sess.viewer != nil {
				_ = sess.viewer.WriteBinary(buf[:n])
			}
			sess.streamMu.Unlock()
		}
		if err != nil {
			break
		}
	}
	code, _ := proc.Wait()
	sess.streamMu.Lock()
	defer sess.streamMu.Unlock()
	sess.MarkExited(code)
	if sess.viewer != nil {
		msg, _ := json.Marshal(ControlMessage{Type: ControlExit, Code: code})
		_ = sess.viewer.WriteText(msg)
		_ = sess.viewer.Close()
	}
}
