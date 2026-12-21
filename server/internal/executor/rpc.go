package executor

import (
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"webos-autolang-scheduler/internal/cache"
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

// RuntimeServices holds shared host-side services exposed to executor subprocesses
// through permission-checked bidirectional JSONL RPC.
type RuntimeServices struct {
	Cache      cache.Store
	TempConfig tempfs.Config
	Cloud      CloudBridge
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
	req ExecutionRequest,
	runSpace *tempfs.RunSpace,
	rpc *RPCRequest,
) RPCResponse {
	if s == nil {
		return rpcErr(rpc.ID, "STORAGE_UNAVAILABLE: Dịch vụ runtime chưa được cấu hình")
	}
	ownerID := req.OwnerID
	if ownerID == "" {
		ownerID = "default-owner"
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
	default:
		return rpcErr(rpc.ID, fmt.Sprintf("Dịch vụ RPC không hỗ trợ: %s", rpc.Service))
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
