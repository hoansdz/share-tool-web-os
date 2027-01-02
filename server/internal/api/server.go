package api

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"webos-autolang-scheduler/internal/ai"
	"webos-autolang-scheduler/internal/boundaries"
	"webos-autolang-scheduler/internal/cache"
	"webos-autolang-scheduler/internal/cron"
	"webos-autolang-scheduler/internal/monitor"
	"webos-autolang-scheduler/internal/notify"
	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
	"webos-autolang-scheduler/internal/tempfs"
	"webos-autolang-scheduler/internal/trial"
)

type Server struct {
	Store      store.Store
	Cache      cache.Store
	AI         *ai.Service
	Notify     *notify.Service
	AuthTokens map[string]string // bearer token -> ownerId
	Dispatcher *scheduler.Dispatcher
	Monitor    *monitor.Monitor
	// WakeWorkers tells the worker pool that a run may have been queued. Nil leaves it to polling.
	WakeWorkers    func()
	AllowedOrigins []string
	// Trial runs every schedule once before a deployment replaces the live version.
	// Nil skips the trial (unit tests only).
	Trial       Trial
	StoreKind   string
	WorkerCount int
	TempRoot    string
	StartedAt   time.Time
	exports     *exportGate
	mux         *http.ServeMux
}

// Trial reports the schedules that do not run cleanly. An empty result means all passed.
type Trial interface {
	Run(ctx context.Context, in store.CreateDeploymentInput) []trial.Failure
}

func NewServer(st store.Store, authTokens map[string]string) *Server {
	if st == nil {
		st = store.NewMemoryStore()
	}
	if authTokens == nil {
		authTokens = map[string]string{}
	}
	s := &Server{
		Store:          st,
		AuthTokens:     authTokens,
		AllowedOrigins: []string{"*"},
		StartedAt:      time.Now().UTC(),
		mux:            http.NewServeMux(),
	}
	s.registerRoutes()
	return s
}

func (s *Server) wakeWorkers() {
	if s.WakeWorkers != nil {
		s.WakeWorkers()
	}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Get("Origin")
	allowOrigin := "*"
	if len(s.AllowedOrigins) > 0 && s.AllowedOrigins[0] != "*" {
		allowOrigin = ""
		for _, allowed := range s.AllowedOrigins {
			if strings.TrimSpace(allowed) == origin {
				allowOrigin = origin
				break
			}
		}
	}
	// Exported schedules are called from games and sites on any origin.
	if strings.HasPrefix(r.URL.Path, publicPathPrefix) {
		allowOrigin = "*"
	}
	if allowOrigin != "" {
		w.Header().Set("Access-Control-Allow-Origin", allowOrigin)
	}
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

const (
	maxDeploymentBodyBytes = 4 * 1024 * 1024
	maxTaskBodyBytes       = 256 * 1024
	maxExecuteBodyBytes    = 256 * 1024
	maxCallBodyBytes       = 256 * 1024
)

func decodeJSONBody(w http.ResponseWriter, r *http.Request, limit int64, dst any, tooLargeMsg string) bool {
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeErr(w, http.StatusRequestEntityTooLarge, tooLargeMsg)
			return false
		}
		writeErr(w, http.StatusBadRequest, "Nội dung JSON không hợp lệ")
		return false
	}
	return true
}

func (s *Server) checkTaskProjectScope(w http.ResponseWriter, r *http.Request, ownerID, taskID string) bool {
	projectID := strings.TrimSpace(r.URL.Query().Get("projectId"))
	if projectID == "" {
		return true
	}
	sum, ok := s.Store.GetTask(ownerID, taskID)
	if !ok || sum.ProjectID != projectID {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return false
	}
	return true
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
	tokenBytes := []byte(token)
	var matchedOwner string
	matched := 0
	for candidate, owner := range s.AuthTokens {
		if subtle.ConstantTimeCompare([]byte(candidate), tokenBytes) == 1 {
			matchedOwner = owner
			matched = 1
		}
	}
	return matchedOwner, matched == 1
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
	s.mux.HandleFunc("GET /health/live", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":     true,
			"status": "live",
		})
	})
	s.mux.HandleFunc("GET /health/ready", func(w http.ResponseWriter, r *http.Request) {
		type pinger interface {
			Ping(ctx context.Context) error
		}
		if p, ok := s.Store.(pinger); ok {
			ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()
			if err := p.Ping(ctx); err != nil {
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{
					"ok":     false,
					"status": "not_ready",
					"reason": "database_unavailable",
				})
				return
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":     true,
			"status": "ready",
		})
	})

	// Execute (Builder API: start / last / lastOrStart) & synchronous request/response call
	s.mux.HandleFunc("POST /v1/execute", s.withAuth(s.handleExecute))
	s.mux.HandleFunc("POST /v1/call", s.withAuth(s.handleCall))
	s.mux.HandleFunc("GET /v1/storage/usage", s.withAuth(s.handleStorageUsage))
	s.mux.HandleFunc("GET /v1/metrics", s.withAuth(s.handleMetrics))
	s.mux.HandleFunc("GET /v1/metrics/scripts", s.withAuth(s.handleScriptMetrics))
	s.mux.HandleFunc("GET /v1/system/resources", s.withAuth(s.handleSystemResources))
	s.mux.HandleFunc("POST /v1/scheduler/wake", s.withAuth(s.handleWake))

	// Deployments & versioning
	s.mux.HandleFunc("POST /v1/deployments", s.withAuth(s.handleCreateDeployment))
	s.mux.HandleFunc("GET /v1/deployments", s.withAuth(s.handleListDeployments))
	s.mux.HandleFunc("GET /v1/deployments/{id}", s.withAuth(s.handleGetDeployment))

	// Cache inspection (owner + project scoped)
	s.mux.HandleFunc("GET /v1/cache", s.withAuth(s.handleListCache))
	s.mux.HandleFunc("GET /v1/cache/usage", s.withAuth(s.handleCacheUsage))
	s.mux.HandleFunc("DELETE /v1/cache", s.withAuth(s.handleDeleteCache))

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
	s.mux.HandleFunc("GET /v1/runs/tree", s.withAuth(s.handleRunTree))
	s.mux.HandleFunc("GET /v1/runs/{id}", s.withAuth(s.handleGetRun))
	s.mux.HandleFunc("POST /v1/runs/{id}/cancel-tree", s.withAuth(s.handleCancelRunTree))
	s.mux.HandleFunc("GET /v1/runs/{id}/logs", s.withAuth(s.handleRunLogs))
	s.mux.HandleFunc("GET /v1/runs/{id}/output", s.withAuth(s.handleRunOutput))

	// Realtime SSE stream
	s.mux.HandleFunc("GET /v1/events", s.withAuth(s.handleEvents))

	// OsAi gateway
	s.mux.HandleFunc("POST /v1/ai/ask", s.withAuth(s.handleAIAsk))
	s.mux.HandleFunc("GET /v1/ai/usage", s.withAuth(s.handleAIUsage))

	// Web Push device notifications
	s.mux.HandleFunc("GET /v1/notify/config", s.withAuth(s.handleNotifyConfig))
	s.mux.HandleFunc("POST /v1/notify/subscribe", s.withAuth(s.handleNotifySubscribe))
	s.mux.HandleFunc("POST /v1/notify/unsubscribe", s.withAuth(s.handleNotifyUnsubscribe))
	s.mux.HandleFunc("POST /v1/notify/test", s.withAuth(s.handleNotifyTest))
	s.mux.HandleFunc("GET /v1/notify/inbox", s.withAuth(s.handleNotifyInbox))
	s.mux.HandleFunc("POST /v1/notify/read", s.withAuth(s.handleNotifyRead))
	s.mux.HandleFunc("POST /v1/notify/clear", s.withAuth(s.handleNotifyClear))

	s.mux.HandleFunc("GET /v1/exports", s.withAuth(s.handleListExports))
	s.mux.HandleFunc("POST /v1/exports/enable", s.withAuth(s.handleChangeExport(
		func(st ExportStore) exportChange { return st.EnableExport })))
	s.mux.HandleFunc("POST /v1/exports/disable", s.withAuth(s.handleChangeExport(
		func(st ExportStore) exportChange { return st.DisableExport })))
	s.mux.HandleFunc("POST /v1/exports/rotate", s.withAuth(s.handleChangeExport(
		func(st ExportStore) exportChange { return st.RotateExportKey })))
	s.mux.HandleFunc("POST /v1/public/{id}", s.handlePublicCall)
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Dispatcher == nil {
		writeErr(w, http.StatusServiceUnavailable, "Kênh sự kiện realtime chưa sẵn sàng")
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeErr(w, http.StatusInternalServerError, "Server không hỗ trợ streaming")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)
	fmt.Fprintf(w, ": connected\n\n")
	flusher.Flush()

	ch, unsub := s.Dispatcher.Subscribe(ownerID)
	defer unsub()

	keepAlive := time.NewTicker(20 * time.Second)
	defer keepAlive.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-keepAlive.C:
			fmt.Fprintf(w, ": ping\n\n")
			flusher.Flush()
		case ev, open := <-ch:
			if !open {
				return
			}
			raw, err := json.Marshal(ev)
			if err != nil {
				continue
			}
			fmt.Fprintf(w, "event: %s\ndata: %s\n\n", ev.Type, raw)
			flusher.Flush()
		}
	}
}

func (s *Server) handleCreateDeployment(w http.ResponseWriter, r *http.Request, ownerID string) {
	var body struct {
		ProjectID       string `json:"projectId"`
		SourceHash      string `json:"sourceHash"`
		CompilerVersion string `json:"compilerVersion"`
		SDKVersion      string `json:"sdkVersion"`
		Schedules       []struct {
			Name     string                `json:"name"`
			Source   string                `json:"source"`
			Manifest *store.ScriptManifest `json:"manifest,omitempty"`
		} `json:"schedules"`
		SharedModules map[string]string `json:"sharedModules"`
		ServerModules map[string]string `json:"serverModules"`
	}
	if !decodeJSONBody(w, r, maxDeploymentBodyBytes, &body, "Nội dung bản triển khai vượt quá giới hạn 4 MB") {
		return
	}
	if strings.TrimSpace(body.ProjectID) == "" || len(body.Schedules) == 0 {
		writeErr(w, http.StatusBadRequest, "Thiếu projectId hoặc danh sách schedules")
		return
	}
	scheduleSources := make(map[string]string, len(body.Schedules))
	for _, item := range body.Schedules {
		if strings.TrimSpace(item.Name) == "" {
			writeErr(w, http.StatusBadRequest, "Tên schedule không được để trống")
			return
		}
		if item.Manifest != nil && item.Manifest.Result != nil && item.Manifest.Result.RetentionDays > store.DefaultRetentionDays {
			writeErr(w, http.StatusUnprocessableEntity, fmt.Sprintf("Schedule %q có retentionDays vượt quá giới hạn %d ngày", item.Name, store.DefaultRetentionDays))
			return
		}
		if err := store.ValidateExportManifest(item.Manifest); err != nil {
			writeErr(w, http.StatusUnprocessableEntity, fmt.Sprintf("Schedule %q: %v", item.Name, err))
			return
		}
		scheduleSources[item.Name] = item.Source
	}

	if diags := boundaries.ValidateServerDeployment(scheduleSources, body.SharedModules, body.ServerModules); len(diags) > 0 {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
			"error":       "Triển khai vi phạm ranh giới module hoặc SDK",
			"diagnostics": diags,
		})
		return
	}

	in := store.CreateDeploymentInput{
		OwnerID:         ownerID,
		ProjectID:       body.ProjectID,
		SourceHash:      body.SourceHash,
		CompilerVersion: body.CompilerVersion,
		SDKVersion:      body.SDKVersion,
		Schedules:       body.Schedules,
		SharedModules:   body.SharedModules,
		ServerModules:   body.ServerModules,
	}
	if s.Trial != nil {
		if failures := s.Trial.Run(r.Context(), in); len(failures) > 0 {
			lines := make([]string, 0, len(failures))
			for _, f := range failures {
				lines = append(lines, f.Schedule+": "+f.Error)
			}
			writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
				"error":    "Chạy thử Schedule thất bại, bản đang chạy được giữ nguyên.\n" + strings.Join(lines, "\n"),
				"failures": failures,
			})
			return
		}
	}

	dep, _, err := s.Store.SaveDeployment(in)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": store.ExplainSaveError(err)})
		return
	}
	writeJSON(w, http.StatusCreated, dep)
}

func (s *Server) handleListDeployments(w http.ResponseWriter, r *http.Request, ownerID string) {
	projectID := r.URL.Query().Get("projectId")
	writeJSON(w, http.StatusOK, s.Store.ListDeployments(ownerID, projectID))
}

func (s *Server) handleGetDeployment(w http.ResponseWriter, r *http.Request, ownerID string) {
	dep, scripts, ok := s.Store.GetDeployment(ownerID, r.PathValue("id"))
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy deployment")
		return
	}
	scriptNames := make([]string, 0, len(scripts))
	scriptDetails := make([]map[string]any, 0, len(scripts))
	for _, scr := range scripts {
		scriptNames = append(scriptNames, scr.Name)
		detail := map[string]any{"name": scr.Name, "description": "", "permissions": []string{}}
		if scr.Manifest != nil {
			detail["description"] = scr.Manifest.Description
			if scr.Manifest.Permissions != nil {
				detail["permissions"] = scr.Manifest.Permissions
			}
		}
		scriptDetails = append(scriptDetails, detail)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":              dep.ID,
		"projectId":       dep.ProjectID,
		"ownerId":         dep.OwnerID,
		"version":         dep.Version,
		"sourceHash":      dep.SourceHash,
		"compilerVersion": dep.CompilerVersion,
		"sdkVersion":      dep.SDKVersion,
		"status":          dep.Status,
		"createdAt":       dep.CreatedAt,
		"scripts":         scriptNames,
		"scriptDetails":   scriptDetails,
	})
}

func (s *Server) handleCall(w http.ResponseWriter, r *http.Request, ownerID string) {
	var body struct {
		ProjectID      string         `json:"projectId"`
		DeploymentID   string         `json:"deploymentId"`
		Script         string         `json:"script"`
		Input          map[string]any `json:"input"`
		TimeoutSeconds int            `json:"timeoutSeconds"`
	}
	if !decodeJSONBody(w, r, maxCallBodyBytes, &body, "Nội dung yêu cầu gọi đồng bộ vượt quá giới hạn 256 KB") {
		return
	}
	if strings.TrimSpace(body.ProjectID) == "" || strings.TrimSpace(body.Script) == "" {
		writeErr(w, http.StatusBadRequest, "Thiếu projectId hoặc script")
		return
	}
	timeoutSec := body.TimeoutSeconds
	if timeoutSec <= 0 {
		timeoutSec = 30
	}
	if timeoutSec > 60 {
		timeoutSec = 60
	}
	watch := s.watchRuns(ownerID)
	defer watch.stop()
	autoDel := true
	execRes, err := s.Store.Execute(store.ExecuteInput{
		OwnerID:      ownerID,
		ProjectID:    body.ProjectID,
		DeploymentID: body.DeploymentID,
		ScriptName:   body.Script,
		Operation:    "start",
		TaskName:     "none",
		AutoDelete:   &autoDel,
		Input:        body.Input,
		Trigger:      &cron.TriggerSpec{Type: "immediate"},
	})
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeErr(w, http.StatusNotFound, err.Error())
		case errors.Is(err, store.ErrConflict):
			writeErr(w, http.StatusConflict, err.Error())
		default:
			writeErr(w, http.StatusBadRequest, err.Error())
		}
		return
	}
	s.wakeWorkers()
	run, err := watch.wait(r.Context(), execRes.RunID, time.Duration(timeoutSec)*time.Second)
	switch {
	case errors.Is(err, errRunWaitTimeout):
		_, _ = s.Store.CancelTask(ownerID, execRes.TaskID)
		writeJSON(w, http.StatusGatewayTimeout, map[string]any{
			"taskId": execRes.TaskID,
			"runId":  execRes.RunID,
			"status": store.StatusTimeout,
			"error":  fmt.Sprintf("Yêu cầu .call() vượt quá thời gian chờ (%ds)", timeoutSec),
		})
	case err != nil:
		_, _ = s.Store.CancelTask(ownerID, execRes.TaskID)
	case run.Status == store.StatusCompleted:
		out, _, _ := s.Store.GetRunValidOutput(ownerID, run.ID, time.Now().UTC())
		writeJSON(w, http.StatusOK, map[string]any{
			"taskId":       execRes.TaskID,
			"runId":        run.ID,
			"deploymentId": execRes.DeploymentID,
			"status":       run.Status,
			"output":       out,
		})
	default:
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
			"taskId":       execRes.TaskID,
			"runId":        run.ID,
			"deploymentId": execRes.DeploymentID,
			"status":       run.Status,
			"error":        run.Error,
		})
	}
}

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request, ownerID string) {
	projectID := strings.TrimSpace(r.URL.Query().Get("projectId"))
	tasks := s.Store.ListTasks(ownerID, projectID, "", "")
	var pending, running, waitingChildren, retryWait, completed, failed int
	for _, t := range tasks {
		switch t.Status {
		case store.StatusQueued:
			pending++
		case store.StatusRunning, store.StatusCancelling:
			running++
		case store.StatusWaitingChildren:
			waitingChildren++
		case store.StatusRetryWait:
			retryWait++
		case store.StatusCompleted:
			completed++
		case store.StatusFailed, store.StatusTimeout, store.StatusCancelled:
			failed++
		}
	}
	var cacheUsed, cacheQuota int64
	if s.Cache != nil {
		if projectID != "" {
			cacheUsed = s.Cache.GetUsage(ownerID, projectID)
		} else {
			cacheUsed = s.Cache.TotalUsageBytes()
		}
		cacheQuota = s.Cache.GetQuota()
	}
	var tempUsed int64
	if s.TempRoot != "" {
		tempUsed = tempfs.TotalUsageBytes(s.TempRoot)
	}
	uptime := int64(time.Since(s.StartedAt).Seconds())
	if uptime < 0 {
		uptime = 0
	}
	resp := map[string]any{
		"storeKind":            s.StoreKind,
		"activeWorkers":        s.WorkerCount,
		"uptimeSeconds":        uptime,
		"totalTasks":           len(tasks),
		"pendingTasks":         pending,
		"runningTasks":         running,
		"waitingChildrenTasks": waitingChildren,
		"retryWaitTasks":       retryWait,
		"completedTasks":       completed,
		"failedTasks":          failed,
		"cacheUsedBytes":       cacheUsed,
		"cacheQuotaBytes":      cacheQuota,
		"tempUsedBytes":        tempUsed,
		"storageUsage":         s.Store.GetStorageUsage(ownerID),
		"limits":               s.Store.GetLimits(),
	}
	if s.Monitor != nil {
		resp["container"] = s.Monitor.Snapshot()
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleScriptMetrics(w http.ResponseWriter, r *http.Request, ownerID string) {
	scriptName := strings.TrimSpace(r.URL.Query().Get("script"))
	writeJSON(w, http.StatusOK, s.Store.GetMetricSummary(ownerID, scriptName))
}

func (s *Server) handleSystemResources(w http.ResponseWriter, _ *http.Request, _ string) {
	if s.Monitor == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":         "online",
			"baseWorkers":    s.WorkerCount,
			"allowedWorkers": s.WorkerCount,
		})
		return
	}
	writeJSON(w, http.StatusOK, s.Monitor.Snapshot())
}

func (s *Server) handleWake(w http.ResponseWriter, _ *http.Request, _ string) {
	now := time.Now().UTC()
	enqueued := s.Store.EnqueueDueTasks(now)
	recovered := s.Store.RecoverExpiredLeases(now)
	promoted := s.Store.PromoteRetryWaitRuns(now)
	woken := s.Store.ResolveWaitingParents(now)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"enqueued":  enqueued,
		"recovered": recovered,
		"promoted":  promoted,
		"woken":     woken,
	})
}

func (s *Server) handleRunTree(w http.ResponseWriter, r *http.Request, ownerID string) {
	projectID := strings.TrimSpace(r.URL.Query().Get("projectId"))
	writeJSON(w, http.StatusOK, s.Store.ListRunTree(ownerID, projectID))
}

func (s *Server) handleCancelRunTree(w http.ResponseWriter, r *http.Request, ownerID string) {
	cancelled := s.Store.CancelRunTree(ownerID, r.PathValue("id"), time.Now().UTC())
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "cancelled": cancelled})
}

func (s *Server) handleListCache(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Cache == nil {
		writeErr(w, http.StatusServiceUnavailable, "Dịch vụ cache chưa sẵn sàng")
		return
	}
	projectID := strings.TrimSpace(r.URL.Query().Get("projectId"))
	if projectID == "" {
		writeErr(w, http.StatusBadRequest, "Thiếu projectId")
		return
	}
	writeJSON(w, http.StatusOK, s.Cache.List(ownerID, projectID))
}

func (s *Server) handleCacheUsage(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Cache == nil {
		writeErr(w, http.StatusServiceUnavailable, "Dịch vụ cache chưa sẵn sàng")
		return
	}
	projectID := strings.TrimSpace(r.URL.Query().Get("projectId"))
	if projectID == "" {
		writeErr(w, http.StatusBadRequest, "Thiếu projectId")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"projectId":  projectID,
		"usedBytes":  s.Cache.GetUsage(ownerID, projectID),
		"quotaBytes": s.Cache.GetQuota(),
	})
}

func (s *Server) handleDeleteCache(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.Cache == nil {
		writeErr(w, http.StatusServiceUnavailable, "Dịch vụ cache chưa sẵn sàng")
		return
	}
	projectID := strings.TrimSpace(r.URL.Query().Get("projectId"))
	if projectID == "" {
		writeErr(w, http.StatusBadRequest, "Thiếu projectId")
		return
	}
	key := strings.TrimSpace(r.URL.Query().Get("key"))
	if key != "" {
		removed := s.Cache.Remove(ownerID, projectID, key)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": removed})
		return
	}
	count := s.Cache.Clear(ownerID, projectID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "cleared": count})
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
	if !decodeJSONBody(w, r, maxTaskBodyBytes, &body, "Nội dung yêu cầu tạo tác vụ vượt quá giới hạn 256 KB") {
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
	s.wakeWorkers()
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
	if projectID := strings.TrimSpace(r.URL.Query().Get("projectId")); projectID != "" && sum.ProjectID != projectID {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleDeleteTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	taskID := r.PathValue("id")
	if !s.checkTaskProjectScope(w, r, ownerID, taskID) {
		return
	}
	if !s.Store.DeleteTask(ownerID, taskID) {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleCancelTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	taskID := r.PathValue("id")
	if !s.checkTaskProjectScope(w, r, ownerID, taskID) {
		return
	}
	sum, ok := s.Store.CancelTask(ownerID, taskID)
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleRestartTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	taskID := r.PathValue("id")
	if !s.checkTaskProjectScope(w, r, ownerID, taskID) {
		return
	}
	sum, err := s.Store.RestartTask(ownerID, taskID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "Không tìm thấy task")
			return
		}
		writeErr(w, http.StatusConflict, err.Error())
		return
	}
	s.wakeWorkers()
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleEnableTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	taskID := r.PathValue("id")
	if !s.checkTaskProjectScope(w, r, ownerID, taskID) {
		return
	}
	sum, ok := s.Store.SetTaskEnabled(ownerID, taskID, true)
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleDisableTask(w http.ResponseWriter, r *http.Request, ownerID string) {
	taskID := r.PathValue("id")
	if !s.checkTaskProjectScope(w, r, ownerID, taskID) {
		return
	}
	sum, ok := s.Store.SetTaskEnabled(ownerID, taskID, false)
	if !ok {
		writeErr(w, http.StatusNotFound, "Không tìm thấy task")
		return
	}
	writeJSON(w, http.StatusOK, sum)
}

func (s *Server) handleTaskRuns(w http.ResponseWriter, r *http.Request, ownerID string) {
	taskID := r.PathValue("id")
	if !s.checkTaskProjectScope(w, r, ownerID, taskID) {
		return
	}
	runs, ok := s.Store.GetTaskRuns(ownerID, taskID)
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
	if !decodeJSONBody(w, r, maxExecuteBodyBytes, &body, "Nội dung yêu cầu thực thi vượt quá giới hạn 256 KB") {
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
	if !res.Reused {
		s.wakeWorkers()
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
