package cloud

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	DefaultBucket    = "webos-app-storage"
	DefaultQuotaMB   = 100
	DefaultMaxFileMB = 20
)

var appIDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,63}$`)

// Config configures the server-side Supabase Storage & KV bridge for OsCloud.
// Credentials must come from server-only environment variables and are never
// passed into executor subprocesses.
type Config struct {
	URL            string
	ServiceRoleKey string
	Bucket         string
	QuotaBytes     int64
	MaxFileBytes   int64
	HTTPClient     *http.Client
}

// SupabaseBridge implements executor.CloudBridge using Supabase Storage and
// PostgREST with the server's service role key, strictly scoped by (ownerID, projectID).
type SupabaseBridge struct {
	baseURL      string
	serviceKey   string
	bucket       string
	quotaBytes   int64
	maxFileBytes int64
	client       *http.Client
}

func envPositiveInt64(key string, fallback int64) int64 {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

// NewSupabaseBridge creates a SupabaseBridge from explicit configuration.
func NewSupabaseBridge(cfg Config) (*SupabaseBridge, error) {
	baseURL := strings.TrimRight(strings.TrimSpace(cfg.URL), "/")
	serviceKey := strings.TrimSpace(cfg.ServiceRoleKey)
	if baseURL == "" || serviceKey == "" {
		return nil, errors.New("thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY")
	}
	bucket := strings.TrimSpace(cfg.Bucket)
	if bucket == "" {
		bucket = DefaultBucket
	}
	quotaBytes := cfg.QuotaBytes
	if quotaBytes <= 0 {
		quotaBytes = DefaultQuotaMB * 1024 * 1024
	}
	maxFileBytes := cfg.MaxFileBytes
	if maxFileBytes <= 0 {
		maxFileBytes = DefaultMaxFileMB * 1024 * 1024
	}
	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 25 * time.Second}
	}
	return &SupabaseBridge{
		baseURL:      baseURL,
		serviceKey:   serviceKey,
		bucket:       bucket,
		quotaBytes:   quotaBytes,
		maxFileBytes: maxFileBytes,
		client:       client,
	}, nil
}

// NewSupabaseBridgeFromEnv initializes SupabaseBridge from server environment variables.
// Returns (nil, nil) when SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured.
func NewSupabaseBridgeFromEnv() (*SupabaseBridge, error) {
	rawURL := strings.TrimSpace(os.Getenv("SUPABASE_URL"))
	rawKey := strings.TrimSpace(os.Getenv("SUPABASE_SERVICE_ROLE_KEY"))
	if rawURL == "" || rawKey == "" {
		return nil, nil
	}
	bucket := strings.TrimSpace(os.Getenv("WEBOS_CLOUD_BUCKET"))
	if bucket == "" {
		bucket = DefaultBucket
	}
	return NewSupabaseBridge(Config{
		URL:            rawURL,
		ServiceRoleKey: rawKey,
		Bucket:         bucket,
		QuotaBytes:     envPositiveInt64("WEBOS_CLOUD_QUOTA_MB", DefaultQuotaMB) * 1024 * 1024,
		MaxFileBytes:   envPositiveInt64("WEBOS_CLOUD_MAX_FILE_MB", DefaultMaxFileMB) * 1024 * 1024,
	})
}

func normalizeAppID(raw string) (string, error) {
	clean := strings.ToLower(strings.TrimSpace(raw))
	if !appIDRe.MatchString(clean) {
		return "", fmt.Errorf("INVALID_PATH: projectId/appId không hợp lệ: %q", raw)
	}
	return clean, nil
}

func normalizeRelativePath(raw string, allowEmpty bool) (string, error) {
	trimmed := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	if trimmed == "" {
		if allowEmpty {
			return "", nil
		}
		return "", errors.New("INVALID_PATH: đường dẫn tệp không được để trống")
	}
	if strings.ContainsRune(trimmed, 0) || strings.HasPrefix(trimmed, "/") || (len(trimmed) >= 2 && trimmed[1] == ':') {
		return "", errors.New("INVALID_PATH: đường dẫn tuyệt đối không được phép")
	}
	parts := strings.Split(trimmed, "/")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if part == "" || part == "." {
			continue
		}
		if part == ".." {
			return "", errors.New("INVALID_PATH: không cho phép truy cập vượt thư mục")
		}
		out = append(out, part)
	}
	if len(out) == 0 {
		if allowEmpty {
			return "", nil
		}
		return "", errors.New("INVALID_PATH: đường dẫn tệp không hợp lệ")
	}
	return strings.Join(out, "/"), nil
}

func encodeStoragePath(objectPath string) string {
	parts := strings.Split(objectPath, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}

func (b *SupabaseBridge) objectPath(ownerID, projectID, rel string) (string, string, error) {
	owner := strings.TrimSpace(ownerID)
	if owner == "" || strings.ContainsAny(owner, "/\\") || owner == ".." {
		return "", "", errors.New("INVALID_PATH: ownerId không hợp lệ")
	}
	appID, err := normalizeAppID(projectID)
	if err != nil {
		return "", "", err
	}
	normRel, err := normalizeRelativePath(rel, false)
	if err != nil {
		return "", "", err
	}
	return owner + "/" + appID + "/" + encodeStorageKey(normRel), normRel, nil
}

func (b *SupabaseBridge) newRequest(method, endpoint string, body io.Reader, contentType string) (*http.Request, error) {
	req, err := http.NewRequest(method, endpoint, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("apikey", b.serviceKey)
	req.Header.Set("Authorization", "Bearer "+b.serviceKey)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	return req, nil
}

func readBodyLimited(r io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("QUOTA_EXCEEDED: dữ liệu vượt quá giới hạn %d bytes", limit)
	}
	return data, nil
}

func (b *SupabaseBridge) writeBytes(ownerID, projectID, rel string, data []byte) error {
	if int64(len(data)) > b.maxFileBytes {
		return fmt.Errorf("QUOTA_EXCEEDED: tệp vượt quá giới hạn %d MB", b.maxFileBytes/(1024*1024))
	}
	objPath, _, err := b.objectPath(ownerID, projectID, rel)
	if err != nil {
		return err
	}
	endpoint := fmt.Sprintf("%s/storage/v1/object/%s/%s", b.baseURL, url.PathEscape(b.bucket), encodeStoragePath(objPath))
	req, err := b.newRequest(http.MethodPost, endpoint, bytes.NewReader(data), "application/octet-stream")
	if err != nil {
		return err
	}
	req.Header.Set("x-upsert", "true")
	resp, err := b.client.Do(req)
	if err != nil {
		return fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("STORAGE_UNAVAILABLE: Supabase Storage HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return nil
}

func (b *SupabaseBridge) readBytes(ownerID, projectID, rel string) ([]byte, error) {
	objPath, _, err := b.objectPath(ownerID, projectID, rel)
	if err != nil {
		return nil, err
	}
	endpoint := fmt.Sprintf("%s/storage/v1/object/%s/%s", b.baseURL, url.PathEscape(b.bucket), encodeStoragePath(objPath))
	req, err := b.newRequest(http.MethodGet, endpoint, nil, "")
	if err != nil {
		return nil, err
	}
	resp, err := b.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusBadRequest {
		return nil, errors.New("FILE_NOT_FOUND: không tìm thấy tệp trên Cloud")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return nil, fmt.Errorf("STORAGE_UNAVAILABLE: Supabase Storage HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return readBodyLimited(resp.Body, b.maxFileBytes)
}

func (b *SupabaseBridge) WriteText(ownerID, projectID, path, content string) error {
	return b.writeBytes(ownerID, projectID, path, []byte(content))
}

func (b *SupabaseBridge) ReadText(ownerID, projectID, path string) (string, error) {
	data, err := b.readBytes(ownerID, projectID, path)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func (b *SupabaseBridge) WriteBase64(ownerID, projectID, path, encoded string) error {
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return errors.New("INVALID_PATH: nội dung base64 không hợp lệ")
	}
	return b.writeBytes(ownerID, projectID, path, data)
}

func (b *SupabaseBridge) ReadBase64(ownerID, projectID, path string) (string, error) {
	data, err := b.readBytes(ownerID, projectID, path)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(data), nil
}

func (b *SupabaseBridge) Exists(ownerID, projectID, path string) (bool, error) {
	objPath, _, err := b.objectPath(ownerID, projectID, path)
	if err != nil {
		return false, err
	}
	endpoint := fmt.Sprintf("%s/storage/v1/object/%s/%s", b.baseURL, url.PathEscape(b.bucket), encodeStoragePath(objPath))
	req, err := b.newRequest(http.MethodHead, endpoint, nil, "")
	if err != nil {
		return false, err
	}
	resp, err := b.client.Do(req)
	if err != nil {
		return false, fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusBadRequest {
		return false, nil
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return true, nil
	}
	return false, fmt.Errorf("STORAGE_UNAVAILABLE: Supabase Storage HTTP %d", resp.StatusCode)
}

func (b *SupabaseBridge) Size(ownerID, projectID, path string) (int64, error) {
	objPath, _, err := b.objectPath(ownerID, projectID, path)
	if err != nil {
		return 0, err
	}
	endpoint := fmt.Sprintf("%s/storage/v1/object/%s/%s", b.baseURL, url.PathEscape(b.bucket), encodeStoragePath(objPath))
	req, err := b.newRequest(http.MethodHead, endpoint, nil, "")
	if err != nil {
		return 0, err
	}
	resp, err := b.client.Do(req)
	if err != nil {
		return 0, fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusBadRequest {
		return 0, errors.New("FILE_NOT_FOUND: không tìm thấy tệp trên Cloud")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, fmt.Errorf("STORAGE_UNAVAILABLE: Supabase Storage HTTP %d", resp.StatusCode)
	}
	if resp.ContentLength >= 0 {
		return resp.ContentLength, nil
	}
	raw := resp.Header.Get("Content-Length")
	if v, parseErr := strconv.ParseInt(raw, 10, 64); parseErr == nil {
		return v, nil
	}
	return 0, nil
}

func (b *SupabaseBridge) Delete(ownerID, projectID, path string) error {
	objPath, _, err := b.objectPath(ownerID, projectID, path)
	if err != nil {
		return err
	}
	endpoint := fmt.Sprintf("%s/storage/v1/object/%s", b.baseURL, url.PathEscape(b.bucket))
	payload, _ := json.Marshal(map[string]any{"prefixes": []string{objPath}})
	req, err := b.newRequest(http.MethodDelete, endpoint, bytes.NewReader(payload), "application/json")
	if err != nil {
		return err
	}
	resp, err := b.client.Do(req)
	if err != nil {
		return fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("STORAGE_UNAVAILABLE: Supabase Storage HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return nil
}

func (b *SupabaseBridge) List(ownerID, projectID, path string) (string, error) {
	owner := strings.TrimSpace(ownerID)
	if owner == "" || strings.ContainsAny(owner, "/\\") || owner == ".." {
		return "", errors.New("INVALID_PATH: ownerId không hợp lệ")
	}
	appID, err := normalizeAppID(projectID)
	if err != nil {
		return "", err
	}
	relDir, err := normalizeRelativePath(path, true)
	if err != nil {
		return "", err
	}
	prefix := owner + "/" + appID
	if relDir != "" {
		prefix += "/" + encodeStorageKey(relDir)
	}
	endpoint := fmt.Sprintf("%s/storage/v1/object/list/%s", b.baseURL, url.PathEscape(b.bucket))
	payload, _ := json.Marshal(map[string]any{"prefix": prefix, "limit": 500})
	req, err := b.newRequest(http.MethodPost, endpoint, bytes.NewReader(payload), "application/json")
	if err != nil {
		return "", err
	}
	resp, err := b.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return "", fmt.Errorf("STORAGE_UNAVAILABLE: Supabase Storage HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	var rawItems []struct {
		ID        *string        `json:"id"`
		Name      string         `json:"name"`
		UpdatedAt string         `json:"updated_at"`
		CreatedAt string         `json:"created_at"`
		Metadata  map[string]any `json:"metadata"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rawItems); err != nil {
		return "[]", nil
	}
	type listEntry struct {
		Name      string `json:"name"`
		Path      string `json:"path"`
		IsDir     bool   `json:"isDir"`
		Size      int64  `json:"size"`
		UpdatedAt string `json:"updatedAt"`
	}
	out := make([]listEntry, 0, len(rawItems))
	for _, f := range rawItems {
		name := decodeStorageName(f.Name)
		itemPath := name
		if relDir != "" {
			itemPath = relDir + "/" + name
		}
		var sz int64
		if f.Metadata != nil {
			if n, ok := f.Metadata["size"].(float64); ok {
				sz = int64(n)
			}
		}
		updated := f.UpdatedAt
		if updated == "" {
			updated = f.CreatedAt
		}
		out = append(out, listEntry{
			Name:      name,
			Path:      itemPath,
			IsDir:     f.ID == nil,
			Size:      sz,
			UpdatedAt: updated,
		})
	}
	encoded, _ := json.Marshal(out)
	return string(encoded), nil
}

func (b *SupabaseBridge) copyOrMove(action, ownerID, projectID, src, dst string) error {
	srcPath, _, err := b.objectPath(ownerID, projectID, src)
	if err != nil {
		return err
	}
	dstPath, _, err := b.objectPath(ownerID, projectID, dst)
	if err != nil {
		return err
	}
	endpoint := fmt.Sprintf("%s/storage/v1/object/%s", b.baseURL, action)
	payload, _ := json.Marshal(map[string]any{
		"bucketId":       b.bucket,
		"sourceKey":      srcPath,
		"destinationKey": dstPath,
	})
	req, err := b.newRequest(http.MethodPost, endpoint, bytes.NewReader(payload), "application/json")
	if err != nil {
		return err
	}
	resp, err := b.client.Do(req)
	if err != nil {
		return fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("STORAGE_UNAVAILABLE: Supabase Storage HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return nil
}

func (b *SupabaseBridge) Copy(ownerID, projectID, source, destination string) error {
	return b.copyOrMove("copy", ownerID, projectID, source, destination)
}

func (b *SupabaseBridge) Move(ownerID, projectID, source, destination string) error {
	return b.copyOrMove("move", ownerID, projectID, source, destination)
}

func (b *SupabaseBridge) GetUsage(ownerID, projectID string) (int64, error) {
	appID, err := normalizeAppID(projectID)
	if err != nil {
		return 0, err
	}
	var total int64

	kvURL := fmt.Sprintf("%s/rest/v1/webos_app_cloud_kv?select=size_bytes&owner_id=eq.%s&app_id=eq.%s",
		b.baseURL, url.QueryEscape(ownerID), url.QueryEscape(appID))
	reqKV, err := b.newRequest(http.MethodGet, kvURL, nil, "")
	if err == nil {
		if resp, doErr := b.client.Do(reqKV); doErr == nil {
			defer resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				var rows []struct {
					SizeBytes int64 `json:"size_bytes"`
				}
				if json.NewDecoder(resp.Body).Decode(&rows) == nil {
					for _, r := range rows {
						total += r.SizeBytes
					}
				}
			}
		}
	}

	usageURL := fmt.Sprintf("%s/rest/v1/webos_app_cloud_usage?select=file_bytes&owner_id=eq.%s&app_id=eq.%s",
		b.baseURL, url.QueryEscape(ownerID), url.QueryEscape(appID))
	reqUsage, err := b.newRequest(http.MethodGet, usageURL, nil, "")
	if err == nil {
		if resp, doErr := b.client.Do(reqUsage); doErr == nil {
			defer resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				var rows []struct {
					FileBytes int64 `json:"file_bytes"`
				}
				if json.NewDecoder(resp.Body).Decode(&rows) == nil && len(rows) > 0 {
					total += rows[0].FileBytes
				}
			}
		}
	}

	return total, nil
}

func (b *SupabaseBridge) GetQuota(_, _ string) (int64, error) {
	return b.quotaBytes, nil
}

func (b *SupabaseBridge) SetKV(ownerID, projectID, key, value, valueType string) error {
	appID, err := normalizeAppID(projectID)
	if err != nil {
		return err
	}
	cleanKey := strings.TrimSpace(key)
	if cleanKey == "" || len(cleanKey) > 256 {
		return errors.New("INVALID_PATH: key không hợp lệ")
	}
	switch valueType {
	case "string", "int", "double", "bool":
	default:
		valueType = "string"
	}
	payload, _ := json.Marshal(map[string]any{
		"owner_id":   ownerID,
		"app_id":     appID,
		"key":        cleanKey,
		"value":      value,
		"value_type": valueType,
		"size_bytes": len(cleanKey) + len(value),
		"updated_at": time.Now().UTC().Format(time.RFC3339),
	})
	endpoint := fmt.Sprintf("%s/rest/v1/webos_app_cloud_kv?on_conflict=owner_id,app_id,key", b.baseURL)
	req, err := b.newRequest(http.MethodPost, endpoint, bytes.NewReader(payload), "application/json")
	if err != nil {
		return err
	}
	req.Header.Set("Prefer", "resolution=merge-duplicates,return=minimal")
	resp, err := b.client.Do(req)
	if err != nil {
		return fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("STORAGE_UNAVAILABLE: Supabase KV HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return nil
}

func (b *SupabaseBridge) GetKV(ownerID, projectID, key string) (string, bool, error) {
	appID, err := normalizeAppID(projectID)
	if err != nil {
		return "", false, err
	}
	cleanKey := strings.TrimSpace(key)
	if cleanKey == "" {
		return "", false, errors.New("INVALID_PATH: thiếu key")
	}
	endpoint := fmt.Sprintf("%s/rest/v1/webos_app_cloud_kv?select=value&owner_id=eq.%s&app_id=eq.%s&key=eq.%s",
		b.baseURL, url.QueryEscape(ownerID), url.QueryEscape(appID), url.QueryEscape(cleanKey))
	req, err := b.newRequest(http.MethodGet, endpoint, nil, "")
	if err != nil {
		return "", false, err
	}
	resp, err := b.client.Do(req)
	if err != nil {
		return "", false, fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return "", false, fmt.Errorf("STORAGE_UNAVAILABLE: Supabase KV HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	var rows []struct {
		Value string `json:"value"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rows); err != nil {
		return "", false, err
	}
	if len(rows) == 0 {
		return "", false, nil
	}
	return rows[0].Value, true, nil
}

func (b *SupabaseBridge) HasKV(ownerID, projectID, key string) (bool, error) {
	_, found, err := b.GetKV(ownerID, projectID, key)
	return found, err
}

func (b *SupabaseBridge) RemoveKV(ownerID, projectID, key string) error {
	appID, err := normalizeAppID(projectID)
	if err != nil {
		return err
	}
	cleanKey := strings.TrimSpace(key)
	if cleanKey == "" {
		return errors.New("INVALID_PATH: thiếu key")
	}
	endpoint := fmt.Sprintf("%s/rest/v1/webos_app_cloud_kv?owner_id=eq.%s&app_id=eq.%s&key=eq.%s",
		b.baseURL, url.QueryEscape(ownerID), url.QueryEscape(appID), url.QueryEscape(cleanKey))
	req, err := b.newRequest(http.MethodDelete, endpoint, nil, "")
	if err != nil {
		return err
	}
	resp, err := b.client.Do(req)
	if err != nil {
		return fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("STORAGE_UNAVAILABLE: Supabase KV HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return nil
}

func (b *SupabaseBridge) KeysKV(ownerID, projectID string) (string, error) {
	appID, err := normalizeAppID(projectID)
	if err != nil {
		return "", err
	}
	endpoint := fmt.Sprintf("%s/rest/v1/webos_app_cloud_kv?select=key&owner_id=eq.%s&app_id=eq.%s&order=key.asc",
		b.baseURL, url.QueryEscape(ownerID), url.QueryEscape(appID))
	req, err := b.newRequest(http.MethodGet, endpoint, nil, "")
	if err != nil {
		return "", err
	}
	resp, err := b.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("STORAGE_UNAVAILABLE: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return "", fmt.Errorf("STORAGE_UNAVAILABLE: Supabase KV HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	var rows []struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rows); err != nil {
		return "[]", nil
	}
	keys := make([]string, 0, len(rows))
	for _, r := range rows {
		keys = append(keys, r.Key)
	}
	encoded, _ := json.Marshal(keys)
	return string(encoded), nil
}
