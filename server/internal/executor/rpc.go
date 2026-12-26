package executor

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"webos-autolang-scheduler/internal/cache"
	"webos-autolang-scheduler/internal/httpguard"
	"webos-autolang-scheduler/internal/tempfs"
)

// CloudBridge is the server-side storage & KV provider used by OsCloud RPC calls.
// Implementations run inside the parent Go server process so service credentials
// are never passed into untrusted executor subprocesses.
type CloudBridge interface {
	WriteText(ownerID, projectID, path, content string) error
	ReadText(ownerID, projectID, path string) (string, error)
	WriteBase64(ownerID, projectID, path, encoded string) error
	ReadBase64(ownerID, projectID, path string) (string, error)
	Exists(ownerID, projectID, path string) (bool, error)
	Delete(ownerID, projectID, path string) error
	List(ownerID, projectID, path string) (string, error)
	Size(ownerID, projectID, path string) (int64, error)
	Copy(ownerID, projectID, source, destination string) error
	Move(ownerID, projectID, source, destination string) error
	GetUsage(ownerID, projectID string) (int64, error)
	GetQuota(ownerID, projectID string) (int64, error)
	SetKV(ownerID, projectID, key, value, valueType string) error
	GetKV(ownerID, projectID, key string) (value string, found bool, err error)
	HasKV(ownerID, projectID, key string) (bool, error)
	RemoveKV(ownerID, projectID, key string) error
	KeysKV(ownerID, projectID string) (string, error)
}

// TaskBridge exposes scoped parent-child microtask orchestration to OsTask RPC calls
// without exposing the full client Scheduler API to server scripts.
type TaskBridge interface {
	SpawnChild(parentRunID, scriptName, childKey, inputJSON string) (childRunID string, err error)
	ListChildren(parentRunID string) (jsonList string, err error)
	GetChildResult(ownerID, parentRunID, childRunID string) (outputJSON string, status string, err error)
	CancelChild(parentRunID, childRunID string) error
	RetryChild(parentRunID, childRunID string) (newRunID string, err error)
	AreChildrenDone(parentRunID, mode, targetID string) bool
}

// AIBridge exposes host-managed OsAi calls without giving scripts credentials.
type AIBridge interface {
	Ask(ctx context.Context, ownerID, scriptName, prompt, system string, maxTokens int, jsonMode, public bool) (string, error)
	Remaining(ctx context.Context, ownerID string) (int, error)
}

// NotifyBridge exposes host-managed OsNotify calls to enqueue device notifications.
type NotifyBridge interface {
	Send(ctx context.Context, ownerID, projectID, scriptName, runID, title, body, key string) (bool, error)
}

// RuntimeServices holds shared host-side services exposed to executor subprocesses
// through permission-checked bidirectional JSONL RPC.
type RuntimeServices struct {
	Cache      cache.Store
	TempConfig tempfs.Config
	Cloud      CloudBridge
	HTTP       *httpguard.Client
	Tasks      TaskBridge
	AI         AIBridge
	Notify     NotifyBridge
}

func hasPermission(perms []string, required string) bool {
	for _, p := range perms {
		if strings.EqualFold(strings.TrimSpace(p), required) {
			return true
		}
	}
	return false
}

func rpcOK(id, val string) RPCResponse {
	return RPCResponse{ID: id, OK: true, Value: val}
}

func rpcErr(id, msg string) RPCResponse {
	return RPCResponse{ID: id, OK: false, Error: msg}
}

func formatTempErr(err error) string {
	switch {
	case errors.Is(err, tempfs.ErrInvalidPath):
		return "INVALID_PATH: " + err.Error()
	case errors.Is(err, tempfs.ErrFileNotFound):
		return "FILE_NOT_FOUND: " + err.Error()
	case errors.Is(err, tempfs.ErrQuotaExceeded):
		return "QUOTA_EXCEEDED: " + err.Error()
	default:
		return err.Error()
	}
}

func (s *RuntimeServices) handleRPC(
	ctx context.Context,
	req ExecutionRequest,
	runSpace *tempfs.RunSpace,
	rpc *RPCRequest,
) RPCResponse {
	if s == nil {
		return rpcErr(rpc.ID, "STORAGE_UNAVAILABLE: Dịch vụ runtime chưa được cấu hình")
	}
	ownerID := req.OwnerID
	if ownerID == "" {
		// Never guess an owner: a guess would mix the data of different users.
		return rpcErr(rpc.ID, "PERMISSION_DENIED: Lượt chạy không có chủ sở hữu")
	}
	projectID := req.ProjectID
	if projectID == "" {
		projectID = "default-project"
	}

	switch rpc.Service {
	case "cache":
		if !hasPermission(req.Permissions, "cache") {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Schedule chưa được cấp quyền cache")
		}
		if s.Cache == nil {
			return rpcErr(rpc.ID, "STORAGE_UNAVAILABLE: Dịch vụ OsCache chưa sẵn sàng")
		}
		return s.handleCacheRPC(ownerID, projectID, rpc)
	case "temp":
		if !hasPermission(req.Permissions, "temp") {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Schedule chưa được cấp quyền temp")
		}
		if runSpace == nil {
			return rpcErr(rpc.ID, "STORAGE_UNAVAILABLE: Không gian tệp tạm chưa sẵn sàng")
		}
		return s.handleTempRPC(req, ownerID, projectID, runSpace, rpc)
	case "cloud":
		return s.handleCloudRPC(req, ownerID, projectID, rpc)
	case "http":
		return s.handleHttpRPC(req, rpc)
	case "task":
		return s.handleTaskRPC(req, ownerID, rpc)
	case "ai":
		return s.handleAIRPC(ctx, req, ownerID, rpc)
	case "notify":
		return s.handleNotifyRPC(ctx, req, ownerID, projectID, rpc)
	default:
		return rpcErr(rpc.ID, fmt.Sprintf("Dịch vụ RPC không hỗ trợ: %s", rpc.Service))
	}
}

func (s *RuntimeServices) handleTaskRPC(req ExecutionRequest, ownerID string, rpc *RPCRequest) RPCResponse {
	if s.Tasks == nil {
		return rpcErr(rpc.ID, "TASK_UNAVAILABLE: Dịch vụ microtask chưa sẵn sàng")
	}
	arg := func(i int) string {
		if i < len(rpc.Args) {
			return rpc.Args[i]
		}
		return ""
	}
	switch rpc.Method {
	case "spawn":
		childID, err := s.Tasks.SpawnChild(req.RunID, arg(0), arg(1), arg(2))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, childID)
	case "children":
		list, err := s.Tasks.ListChildren(req.RunID)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, list)
	case "result":
		out, status, err := s.Tasks.GetChildResult(ownerID, req.RunID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		payload, _ := json.Marshal(map[string]string{
			"status": status,
			"output": out,
		})
		return rpcOK(rpc.ID, string(payload))
	case "cancelChild":
		if err := s.Tasks.CancelChild(req.RunID, arg(0)); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	case "retryChild":
		newID, err := s.Tasks.RetryChild(req.RunID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, newID)
	case "checkWait":
		done := s.Tasks.AreChildrenDone(req.RunID, arg(0), arg(1))
		return rpcOK(rpc.ID, strconv.FormatBool(done))
	default:
		return rpcErr(rpc.ID, "Phương thức OsTask không hợp lệ: "+rpc.Method)
	}
}

func (s *RuntimeServices) handleAIRPC(ctx context.Context, req ExecutionRequest, ownerID string, rpc *RPCRequest) RPCResponse {
	if !hasPermission(req.Permissions, "ai") {
		return rpcErr(rpc.ID, "PERMISSION_DENIED: Schedule chưa được cấp quyền ai")
	}
	if s.AI == nil {
		return rpcErr(rpc.ID, "AI_NOT_CONFIGURED: Dịch vụ OsAi chưa được cấu hình")
	}
	arg := func(i int) string {
		if i < len(rpc.Args) {
			return rpc.Args[i]
		}
		return ""
	}
	parseMaxTokens := func(raw string) (int, error) {
		if raw == "" {
			return 0, nil
		}
		return strconv.Atoi(raw)
	}
	switch rpc.Method {
	case "ask", "askJson":
		maxTokens, err := parseMaxTokens(arg(2))
		if err != nil {
			return rpcErr(rpc.ID, "AI_BAD_REQUEST: maxTokens không hợp lệ")
		}
		text, err := s.AI.Ask(ctx, ownerID, req.ScriptName, arg(0), arg(1), maxTokens, rpc.Method == "askJson", hasPermission(req.Permissions, "ai.public"))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, text)
	case "remaining":
		rem, err := s.AI.Remaining(ctx, ownerID)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, strconv.Itoa(rem))
	default:
		return rpcErr(rpc.ID, "Phương thức OsAi không hợp lệ: "+rpc.Method)
	}
}

func (s *RuntimeServices) handleNotifyRPC(ctx context.Context, req ExecutionRequest, ownerID, projectID string, rpc *RPCRequest) RPCResponse {
	if !hasPermission(req.Permissions, "notify") {
		return rpcErr(rpc.ID, "PERMISSION_DENIED: Schedule chưa được cấp quyền notify")
	}
	if s.Notify == nil {
		return rpcErr(rpc.ID, "NOTIFY_UNAVAILABLE: Dịch vụ OsNotify chưa sẵn sàng")
	}
	arg := func(i int) string {
		if i < len(rpc.Args) {
			return rpc.Args[i]
		}
		return ""
	}
	switch rpc.Method {
	case "send":
		queued, err := s.Notify.Send(ctx, ownerID, projectID, req.ScriptName, req.RunID, arg(0), arg(1), arg(2))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, strconv.FormatBool(queued))
	default:
		return rpcErr(rpc.ID, "Phương thức OsNotify không hợp lệ: "+rpc.Method)
	}
}

func (s *RuntimeServices) handleHttpRPC(req ExecutionRequest, rpc *RPCRequest) RPCResponse {
	if !hasPermission(req.Permissions, "network") {
		return rpcErr(rpc.ID, "PERMISSION_DENIED: Schedule chưa được cấp quyền network")
	}
	client := s.HTTP
	if client == nil {
		client = httpguard.NewClient()
	}
	arg := func(i int) string {
		if i < len(rpc.Args) {
			return rpc.Args[i]
		}
		return ""
	}
	switch rpc.Method {
	case "getText":
		timeoutSec, _ := strconv.Atoi(arg(1))
		maxBytes, _ := strconv.ParseInt(arg(3), 10, 64)
		resp := client.Do(context.Background(), httpguard.Options{
			Method:          "GET",
			URL:             arg(0),
			TimeoutSeconds:  timeoutSec,
			FollowRedirects: arg(2) == "true",
			MaxBytes:        maxBytes,
			IncludeBody:     true,
		})
		return rpcOK(rpc.ID, httpguard.MarshalResponse(resp))
	case "request":
		timeoutSec := httpguard.DefaultTimeoutSeconds
		if raw := arg(2); raw != "" {
			if parsed, err := strconv.Atoi(raw); err == nil {
				timeoutSec = parsed
			}
		}
		followRedirects := arg(3) == "true"
		var maxBytes int64 = httpguard.DefaultMaxBytes
		if raw := arg(4); raw != "" {
			if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil {
				maxBytes = parsed
			}
		}
		resp := client.Do(context.Background(), httpguard.Options{
			Method:          arg(0),
			URL:             arg(1),
			TimeoutSeconds:  timeoutSec,
			FollowRedirects: followRedirects,
			MaxBytes:        maxBytes,
		})
		return rpcOK(rpc.ID, httpguard.MarshalResponse(resp))
	default:
		return rpcErr(rpc.ID, "Phương thức OsHttp không hợp lệ: "+rpc.Method)
	}
}

func (s *RuntimeServices) handleCacheRPC(ownerID, projectID string, rpc *RPCRequest) RPCResponse {
	arg := func(i int) string {
		if i < len(rpc.Args) {
			return rpc.Args[i]
		}
		return ""
	}
	switch rpc.Method {
	case "set":
		ttl := 300
		if raw := arg(2); raw != "" {
			if parsed, err := strconv.Atoi(raw); err == nil {
				ttl = parsed
			}
		}
		if err := s.Cache.Set(ownerID, projectID, arg(0), arg(1), ttl); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	case "get":
		val, _ := s.Cache.Get(ownerID, projectID, arg(0), arg(1))
		return rpcOK(rpc.ID, val)
	case "has":
		return rpcOK(rpc.ID, strconv.FormatBool(s.Cache.Has(ownerID, projectID, arg(0))))
	case "remove":
		return rpcOK(rpc.ID, strconv.FormatBool(s.Cache.Remove(ownerID, projectID, arg(0))))
	case "clear":
		s.Cache.Clear(ownerID, projectID)
		return rpcOK(rpc.ID, "true")
	case "keys":
		raw, _ := json.Marshal(s.Cache.Keys(ownerID, projectID))
		return rpcOK(rpc.ID, string(raw))
	case "ttl":
		return rpcOK(rpc.ID, strconv.FormatInt(s.Cache.TTL(ownerID, projectID, arg(0)), 10))
	case "getUsage":
		return rpcOK(rpc.ID, strconv.FormatInt(s.Cache.GetUsage(ownerID, projectID), 10))
	case "getQuota":
		return rpcOK(rpc.ID, strconv.FormatInt(s.Cache.GetQuota(), 10))
	default:
		return rpcErr(rpc.ID, "Phương thức OsCache không hợp lệ: "+rpc.Method)
	}
}

func (s *RuntimeServices) handleTempRPC(
	req ExecutionRequest,
	ownerID, projectID string,
	rs *tempfs.RunSpace,
	rpc *RPCRequest,
) RPCResponse {
	arg := func(i int) string {
		if i < len(rpc.Args) {
			return rpc.Args[i]
		}
		return ""
	}
	switch rpc.Method {
	case "writeText":
		if err := rs.WriteText(arg(0), arg(1)); err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, "true")
	case "readText":
		val, err := rs.ReadText(arg(0))
		if err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, val)
	case "appendText":
		if err := rs.AppendText(arg(0), arg(1)); err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, "true")
	case "writeBase64":
		if err := rs.WriteBase64(arg(0), arg(1)); err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, "true")
	case "readBase64":
		val, err := rs.ReadBase64(arg(0))
		if err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, val)
	case "exists":
		ok, err := rs.Exists(arg(0))
		if err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, strconv.FormatBool(ok))
	case "delete":
		if err := rs.Delete(arg(0)); err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, "true")
	case "list":
		items, err := rs.List(arg(0))
		if err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		raw, _ := json.Marshal(items)
		return rpcOK(rpc.ID, string(raw))
	case "size":
		sz, err := rs.Size(arg(0))
		if err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, strconv.FormatInt(sz, 10))
	case "mkdir":
		if err := rs.Mkdir(arg(0)); err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, "true")
	case "copy":
		if err := rs.Copy(arg(0), arg(1)); err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, "true")
	case "move":
		if err := rs.Move(arg(0), arg(1)); err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, "true")
	case "clear":
		if err := rs.Clear(); err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, "true")
	case "getUsage":
		return rpcOK(rpc.ID, strconv.FormatInt(rs.GetUsage(), 10))
	case "getQuota":
		return rpcOK(rpc.ID, strconv.FormatInt(rs.GetQuota(), 10))
	case "downloadFromCloud":
		if !hasPermission(req.Permissions, "cloud.read") {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Cần quyền cloud.read để tải từ Cloud về OsTemp")
		}
		if s.Cloud == nil {
			return rpcErr(rpc.ID, "STORAGE_UNAVAILABLE: Dịch vụ OsCloud chưa được cấu hình")
		}
		encoded, err := s.Cloud.ReadBase64(ownerID, projectID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		if err := rs.WriteBase64(arg(1), encoded); err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		return rpcOK(rpc.ID, "true")
	case "uploadToCloud":
		if !hasPermission(req.Permissions, "cloud.write") {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Cần quyền cloud.write để tải từ OsTemp lên Cloud")
		}
		if s.Cloud == nil {
			return rpcErr(rpc.ID, "STORAGE_UNAVAILABLE: Dịch vụ OsCloud chưa được cấu hình")
		}
		encoded, err := rs.ReadBase64(arg(0))
		if err != nil {
			return rpcErr(rpc.ID, formatTempErr(err))
		}
		if err := s.Cloud.WriteBase64(ownerID, projectID, arg(1), encoded); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	default:
		return rpcErr(rpc.ID, "Phương thức OsTemp không hợp lệ: "+rpc.Method)
	}
}

func (s *RuntimeServices) handleCloudRPC(req ExecutionRequest, ownerID, projectID string, rpc *RPCRequest) RPCResponse {
	if s.Cloud == nil {
		return rpcErr(rpc.ID, "STORAGE_UNAVAILABLE: Dịch vụ OsCloud chưa được cấu hình trên máy chủ")
	}
	arg := func(i int) string {
		if i < len(rpc.Args) {
			return rpc.Args[i]
		}
		return ""
	}
	needRead := func() bool { return hasPermission(req.Permissions, "cloud.read") }
	needWrite := func() bool { return hasPermission(req.Permissions, "cloud.write") }
	needReadShared := func() bool { return hasPermission(req.Permissions, "cloud.readShared") }

	switch rpc.Method {
	case "writeText":
		if !needWrite() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.write")
		}
		if err := s.Cloud.WriteText(ownerID, projectID, arg(0), arg(1)); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	case "readText":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		val, err := s.Cloud.ReadText(ownerID, projectID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, val)
	case "writeBase64":
		if !needWrite() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.write")
		}
		if err := s.Cloud.WriteBase64(ownerID, projectID, arg(0), arg(1)); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	case "readBase64":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		val, err := s.Cloud.ReadBase64(ownerID, projectID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, val)
	case "exists":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		ok, err := s.Cloud.Exists(ownerID, projectID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, strconv.FormatBool(ok))
	case "delete":
		if !needWrite() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.write")
		}
		if err := s.Cloud.Delete(ownerID, projectID, arg(0)); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	case "list":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		raw, err := s.Cloud.List(ownerID, projectID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, raw)
	case "readShared":
		if !needReadShared() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Tác vụ chưa được cấp quyền cloud.readShared.")
		}
		targetAppID, targetPath, err := normalizeSharedCloudTarget(arg(0), arg(1), false)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		val, err := s.Cloud.ReadText(ownerID, targetAppID, targetPath)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, val)
	case "existsShared":
		if !needReadShared() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Tác vụ chưa được cấp quyền cloud.readShared.")
		}
		targetAppID, targetPath, err := normalizeSharedCloudTarget(arg(0), arg(1), false)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		ok, err := s.Cloud.Exists(ownerID, targetAppID, targetPath)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, strconv.FormatBool(ok))
	case "listShared":
		if !needReadShared() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Tác vụ chưa được cấp quyền cloud.readShared.")
		}
		targetAppID, targetPath, err := normalizeSharedCloudTarget(arg(0), arg(1), true)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		raw, err := s.Cloud.List(ownerID, targetAppID, targetPath)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, raw)
	case "size":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		sz, err := s.Cloud.Size(ownerID, projectID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, strconv.FormatInt(sz, 10))
	case "copy":
		if !needRead() || !needWrite() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read và cloud.write")
		}
		if err := s.Cloud.Copy(ownerID, projectID, arg(0), arg(1)); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	case "move":
		if !needRead() || !needWrite() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read và cloud.write")
		}
		if err := s.Cloud.Move(ownerID, projectID, arg(0), arg(1)); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	case "getUsage":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		sz, err := s.Cloud.GetUsage(ownerID, projectID)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, strconv.FormatInt(sz, 10))
	case "getQuota":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		sz, err := s.Cloud.GetQuota(ownerID, projectID)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, strconv.FormatInt(sz, 10))
	case "set":
		if !needWrite() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.write")
		}
		valueType := arg(2)
		if valueType == "" {
			valueType = "string"
		}
		if err := s.Cloud.SetKV(ownerID, projectID, arg(0), arg(1), valueType); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	case "get":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		val, found, err := s.Cloud.GetKV(ownerID, projectID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		if !found {
			return rpcOK(rpc.ID, arg(1))
		}
		return rpcOK(rpc.ID, val)
	case "has":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		ok, err := s.Cloud.HasKV(ownerID, projectID, arg(0))
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, strconv.FormatBool(ok))
	case "remove":
		if !needWrite() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.write")
		}
		if err := s.Cloud.RemoveKV(ownerID, projectID, arg(0)); err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, "true")
	case "keys":
		if !needRead() {
			return rpcErr(rpc.ID, "PERMISSION_DENIED: Thiếu quyền cloud.read")
		}
		raw, err := s.Cloud.KeysKV(ownerID, projectID)
		if err != nil {
			return rpcErr(rpc.ID, err.Error())
		}
		return rpcOK(rpc.ID, raw)
	default:
		return rpcErr(rpc.ID, "Phương thức OsCloud không hợp lệ: "+rpc.Method)
	}
}

func isValidSharedAppID(appID string) bool {
	if len(appID) < 2 || len(appID) > 64 {
		return false
	}
	for i := 0; i < len(appID); i++ {
		c := appID[i]
		isLower := c >= 'a' && c <= 'z'
		isDigit := c >= '0' && c <= '9'
		if i == 0 {
			if !isLower && !isDigit {
				return false
			}
		} else if !isLower && !isDigit && c != '-' {
			return false
		}
	}
	return true
}

func normalizeSharedCloudTarget(appID, rawPath string, allowRoot bool) (string, string, error) {
	if !isValidSharedAppID(appID) {
		return "", "", errors.New("INVALID_PATH: Mã ứng dụng chia sẻ không hợp lệ.")
	}
	if rawPath == "" {
		return "", "", errors.New("INVALID_PATH: Đường dẫn chia sẻ không được để trống.")
	}
	if strings.ContainsRune(rawPath, 0) || strings.Contains(rawPath, "\\") {
		return "", "", errors.New("INVALID_PATH: Đường dẫn chia sẻ chứa ký tự không hợp lệ.")
	}
	if strings.HasPrefix(rawPath, "/") {
		return "", "", errors.New("INVALID_PATH: Không chấp nhận đường dẫn tuyệt đối.")
	}
	lower := strings.ToLower(rawPath)
	if strings.Contains(lower, "%2e") || strings.Contains(lower, "%2f") {
		return "", "", errors.New("INVALID_PATH: Đường dẫn chia sẻ chứa chuỗi mã hóa không được phép.")
	}
	normalized := rawPath
	if allowRoot && strings.HasSuffix(normalized, "/") {
		normalized = normalized[:len(normalized)-1]
	}
	if normalized == "" {
		return "", "", errors.New("INVALID_PATH: Đường dẫn chia sẻ không hợp lệ.")
	}
	for _, seg := range strings.Split(normalized, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return "", "", errors.New("INVALID_PATH: Đường dẫn chia sẻ không hợp lệ.")
		}
	}
	inShared := strings.HasPrefix(normalized, "shared/") || (allowRoot && normalized == "shared")
	if !inShared {
		return "", "", errors.New("PERMISSION_DENIED: Chỉ đọc được thư mục shared/ của ứng dụng khác.")
	}
	return appID, normalized, nil
}
