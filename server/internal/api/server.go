package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"webos-autolang-scheduler/internal/cron"
	"webos-autolang-scheduler/internal/store"
)

type Server struct {
	Store      *store.MemoryStore
	AuthTokens map[string]string // bearer token -> ownerId
	mux        *http.ServeMux
}

func NewServer(st *store.MemoryStore, authTokens map[string]string) *Server {
	if st == nil {
		st = store.NewMemoryStore()
	}
	if authTokens == nil {
		authTokens = map[string]string{}
	}
	s := &Server{
		Store:      st,
		AuthTokens: authTokens,
		mux:        http.NewServeMux(),
	}
	s.registerRoutes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	s.mux.ServeHTTP(w, r)
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeErr(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]any{"error": message})
}

func (s *Server) authenticate(r *http.Request) (string, bool) {
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if !strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		return "", false
	}
	token := strings.TrimSpace(auth[7:])
	if token == "" || len(s.AuthTokens) == 0 {
		return "", false
	}
	owner, ok := s.AuthTokens[token]
	return owner, ok
}

func (s *Server) withAuth(handler func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		owner, ok := s.authenticate(r)
		if !ok {
			writeErr(w, http.StatusUnauthorized, "Yêu cầu xác thực hợp lệ")
			return
		}
		handler(w, r, owner)
	}
}

func (s *Server) registerRoutes() {
	s.mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"service": "webos-autolang-scheduler",
			"runtime": "go",
		})
	})

	// Execute (Builder API: start / last / lastOrStart)
	s.mux.HandleFunc("POST /v1/execute", s.withAuth(s.handleExecute))
	s.mux.HandleFunc("GET /v1/storage/usage", s.withAuth(s.handleStorageUsage))

	// Deployments
	s.mux.HandleFunc("POST /v1/deployments", s.withAuth(s.handleCreateDeployment))
	s.mux.HandleFunc("GET /v1/deployments", s.withAuth(s.handleListDeployments))

	// Tasks
	s.mux.HandleFunc("POST /v1/tasks", s.withAuth(s.handleCreateTask))
	s.mux.HandleFunc("GET /v1/tasks", s.withAuth(s.handleListTasks))
	s.mux.HandleFunc("GET /v1/tasks/{id}", s.withAuth(s.handleGetTask))
	s.mux.HandleFunc("DELETE /v1/tasks/{id}", s.withAuth(s.handleDeleteTask))
	s.mux.HandleFunc("POST /v1/tasks/{id}/cancel", s.withAuth(s.handleCancelTask))
	s.mux.HandleFunc("POST /v1/tasks/{id}/restart", s.withAuth(s.handleRestartTask))
	s.mux.HandleFunc("POST /v1/tasks/{id}/enable", s.withAuth(s.handleEnableTask))
	s.mux.HandleFunc("POST /v1/tasks/{id}/disable", s.withAuth(s.handleDisableTask))
	s.mux.HandleFunc("GET /v1/tasks/{id}/runs", s.withAuth(s.handleTaskRuns))

	// Runs
	s.mux.HandleFunc("GET /v1/runs/{id}", s.withAuth(s.handleGetRun))
	s.mux.HandleFunc("GET /v1/runs/{id}/logs", s.withAuth(s.handleRunLogs))
	s.mux.HandleFunc("GET /v1/runs/{id}/output", s.withAuth(s.handleRunOutput))
}

func (s *Server) handleCreateDeployment(w http.ResponseWriter, r *http.Request, ownerID string) {
	var body struct {
		ProjectID       string `json:"projectId"`
		CompilerVersion string `json:"compilerVersion"`
		SDKVersion      string `json:"sdkVersion"`
		Schedules       []struct {
			Name     string                `json:"name"`
			Source   string                `json:"source"`
			Manifest *store.ScriptManifest `json:"manifest,omitempty"`
		} `json:"schedules"`
		SharedModules map[string]string `json:"sharedModules"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "Nội dung JSON không hợp lệ")
		return
	}
	if strings.TrimSpace(body.ProjectID) == "" || len(body.Schedules) == 0 {
		writeErr(w, http.StatusBadRequest, "Thiếu projectId hoặc danh sách schedules")
		return
	}
	for _, item := range body.Schedules {
		if strings.TrimSpace(item.Name) == "" {
			writeErr(w, http.StatusBadRequest, "Tên schedule không được để trống")
			return
		}
	}
	dep, _ := s.Store.CreateDeployment(store.CreateDeploymentInput{
		OwnerID:         ownerID,
		ProjectID:       body.ProjectID,
		CompilerVersion: body.CompilerVersion,
		SDKVersion:      body.SDKVersion,
		Schedules:       body.Schedules,
		SharedModules:   body.SharedModules,
	})
	writeJSON(w, http.StatusCreated, dep)
}

func (s *Server) handleListDeployments(w http.ResponseWriter, r *http.Request, ownerID string) {
	projectID := r.URL.Query().Get("projectId")
	writeJSON(w, http.StatusOK, s.Store.ListDeployments(ownerID, projectID))
}

func (s *Server) handleCreateTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	var body struct {
		ProjectID    string            `json:"projectId"`
		DeploymentID string            `json:"deploymentId"`
		Script       string            `json:"script"`
		TaskName     string            `json:"taskName"`
		Input        map[string]any    `json:"input"`
		Trigger      *cron.TriggerSpec `json:"trigger"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "Nội dung JSON không hợp lệ")
		return
	}
	if strings.TrimSpace(body.ProjectID) == "" || strings.TrimSpace(body.Script) == "" || strings.TrimSpace(body.TaskName) == "" {
		writeErr(w, http.StatusBadRequest, "Thiếu projectId, script hoặc taskName")
		return
	}
	if body.Input == nil {
		body.Input = map[string]any{}
	}
	sum, existing, err := s.Store.CreateTask(store.CreateTaskInput{
		OwnerID:      ownerID,
		ProjectID:    body.ProjectID,
		DeploymentID: body.DeploymentID,
		ScriptName:   body.Script,
		TaskName:     body.TaskName,
		Input:        body.Input,
		Trigger:      body.Trigger,
	})
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, err.Error())
			return
		}
		if errors.Is(err, store.ErrConflict) {
			writeErr(w, http.StatusConflict, err.Error())
			return
		}
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	status := http.StatusCreated
	if existing {
		status = http.StatusOK
	}
	writeJSON(w, status, sum)
}

func (s *Server) handleListTasks(w http.ResponseWriter, r *http.Request, ownerID string) {
	q := r.URL.Query()
	list := s.Store.ListTasks(ownerID, q.Get("projectId"), q.Get("script"), store.RunStatus(q.Get("status")))
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleGetTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	sum, ok := s.Store.GetTask(ownerID, r.PathValue("id"))
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleDeleteTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	if !s.Store.DeleteTask(ownerID, r.PathValue("id")) {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleCancelTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	sum, ok := s.Store.CancelTask(ownerID, r.PathValue("id"))
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleRestartTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	sum, err := s.Store.RestartTask(ownerID, r.PathValue("id"))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "Không tìm thấy task")
			return
		}
		writeErr(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleEnableTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	sum, ok := s.Store.SetTaskEnabled(ownerID, r.PathValue("id"), true)
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleDisableTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	sum, ok := s.Store.SetTaskEnabled(ownerID, r.PathValue("id"), false)
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleTaskRuns(w http.ResponseWriter, r *http.Request, ownerID string) {
	runs, ok := s.Store.GetTaskRuns(ownerID, r.PathValue("id"))
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, runs)
}

func (s *Server) handleGetRun(w http.ResponseWriter, r *http.Request, ownerID string) {
	run, ok := s.Store.GetRun(ownerID, r.PathValue("id"))
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy lượt chạy")
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) handleRunLogs(w http.ResponseWriter, r *http.Request, ownerID string) {
	logs, ok := s.Store.GetRunLogs(ownerID, r.PathValue("id"))
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy lượt chạy")
		return
	}
	writeJSON(w, http.StatusOK, logs)
}

func (s *Server) handleExecute(w http.ResponseWriter, r *http.Request, ownerID string) {
	var body struct {
		ProjectID     string            `json:"projectId"`
		DeploymentID  string            `json:"deploymentId"`
		Script        string            `json:"script"`
		Operation     string            `json:"operation"`
		TaskName      string            `json:"taskName"`
		AutoDelete    *bool             `json:"autoDelete"`
		MaxAgeSeconds int               `json:"maxAgeSeconds"`
		Input         map[string]any    `json:"input"`
		Trigger       *cron.TriggerSpec `json:"trigger"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "Nội dung JSON không hợp lệ")
		return
	}
	if strings.TrimSpace(body.ProjectID) == "" || strings.TrimSpace(body.Script) == "" {
		writeErr(w, http.StatusBadRequest, "Thiếu projectId hoặc script")
		return
	}
	res, err := s.Store.Execute(store.ExecuteInput{
		OwnerID:       ownerID,
		ProjectID:     body.ProjectID,
		DeploymentID:  body.DeploymentID,
		ScriptName:    body.Script,
		Operation:     body.Operation,
		TaskName:      body.TaskName,
		AutoDelete:    body.AutoDelete,
		MaxAgeSeconds: body.MaxAgeSeconds,
		Input:         body.Input,
		Trigger:       body.Trigger,
	})
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeErr(w, http.StatusNotFound, err.Error())
		case errors.Is(err, store.ErrConflict):
			writeErr(w, http.StatusConflict, err.Error())
		case errors.Is(err, store.ErrQuotaExceeded):
			writeErr(w, http.StatusInsufficientStorage, err.Error())
		default:
			writeErr(w, http.StatusBadRequest, err.Error())
		}
		return
	}
	status := http.StatusCreated
	if res.Reused || res.Operation == "last" {
		status = http.StatusOK
	}
	writeJSON(w, status, res)
}

func (s *Server) handleStorageUsage(w http.ResponseWriter, _ *http.Request, ownerID string) {
	writeJSON(w, http.StatusOK, s.Store.GetStorageUsage(ownerID))
}

func (s *Server) handleRunOutput(w http.ResponseWriter, r *http.Request, ownerID string) {
	out, exists, expired := s.Store.GetRunValidOutput(ownerID, r.PathValue("id"), time.Now().UTC())
	if !exists {
		writeErr(w, http.StatusNotFound, "Không tìm thấy lượt chạy")
		return
	}
	if expired {
		writeErr(w, http.StatusNotFound, "Kết quả lượt chạy đã hết hạn")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"output": out})
}
