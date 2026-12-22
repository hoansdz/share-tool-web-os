package cloud

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
)

const (
	listPageSize = 500
	// PostgREST returns at most 1000 rows per request by default.
	kvPageSize = 1000
)

type storageItem struct {
	// ID is nil for folders.
	ID        *string        `json:"id"`
	Name      string         `json:"name"`
	UpdatedAt string         `json:"updated_at"`
	CreatedAt string         `json:"created_at"`
	Metadata  map[string]any `json:"metadata"`
}

func (f storageItem) size() int64 {
	if n, ok := f.Metadata["size"].(float64); ok {
		return int64(n)
	}
	return 0
}

// listFolder returns every direct child of a storage prefix, across all pages.
func (b *SupabaseBridge) listFolder(prefix string) ([]storageItem, error) {
	endpoint := fmt.Sprintf("%s/storage/v1/object/list/%s", b.baseURL, url.PathEscape(b.bucket))
	var all []storageItem
	for offset := 0; ; offset += listPageSize {
		payload, _ := json.Marshal(map[string]any{
			"prefix": prefix,
			"limit":  listPageSize,
			"offset": offset,
			"sortBy": map[string]string{"column": "name", "order": "asc"},
		})
		var page []storageItem
		if err := b.fetchJSON(http.MethodPost, endpoint, payload, "Supabase Storage", &page); err != nil {
			return nil, err
		}
		all = append(all, page...)
		if len(page) < listPageSize {
			return all, nil
		}
	}
}

// statusError is a non-2xx Supabase answer; Body keeps the error code readable.
type statusError struct {
	Service string
	Status  int
	Body    string
}

func (e *statusError) Error() string {
	return fmt.Sprintf("STORAGE_UNAVAILABLE: %s HTTP %d: %s", e.Service, e.Status, e.Body)
}

func (b *SupabaseBridge) fetchJSON(method, endpoint string, payload []byte, service string, out any) error {
	var body io.Reader
	contentType := ""
	if payload != nil {
		body = bytes.NewReader(payload)
		contentType = "application/json"
	}
	req, err := b.newRequest(method, endpoint, body, contentType)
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
		return &statusError{Service: service, Status: resp.StatusCode, Body: strings.TrimSpace(string(msg))}
	}
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		return fmt.Errorf("STORAGE_UNAVAILABLE: %s trả về dữ liệu không đọc được: %w", service, err)
	}
	return nil
}

type kvRow struct {
	Key       string `json:"key"`
	SizeBytes int64  `json:"size_bytes"`
}

func (b *SupabaseBridge) listKV(ownerID, appID, columns string) ([]kvRow, error) {
	var all []kvRow
	for offset := 0; ; offset += kvPageSize {
		endpoint := fmt.Sprintf("%s/rest/v1/webos_app_cloud_kv?select=%s&owner_id=eq.%s&app_id=eq.%s&order=key.asc&limit=%d&offset=%d",
			b.baseURL, columns, url.QueryEscape(ownerID), url.QueryEscape(appID), kvPageSize, offset)
		var page []kvRow
		if err := b.fetchJSON(http.MethodGet, endpoint, nil, "Supabase KV", &page); err != nil {
			return nil, err
		}
		all = append(all, page...)
		if len(page) < kvPageSize {
			return all, nil
		}
	}
}

type appUsage struct {
	files map[string]int64 // by storage key relative to the app folder
	kv    map[string]int64
	total int64
}

// readUsage adds up real sizes: nothing keeps the webos_app_cloud_usage counters
// up to date. Mirrors readUsage in src/app/api/cloud/[...path]/route.ts.
func (b *SupabaseBridge) readUsage(ownerID, projectID string) (*appUsage, error) {
	owner := strings.TrimSpace(ownerID)
	if owner == "" || strings.ContainsAny(owner, "/\\") || owner == ".." {
		return nil, fmt.Errorf("INVALID_PATH: ownerId không hợp lệ")
	}
	appID, err := normalizeAppID(projectID)
	if err != nil {
		return nil, err
	}
	usage := &appUsage{files: map[string]int64{}, kv: map[string]int64{}}
	root := owner + "/" + appID
	for pending := []string{""}; len(pending) > 0; {
		dir := pending[0]
		pending = pending[1:]
		items, err := b.listFolder(strings.TrimSuffix(root+"/"+dir, "/"))
		if err != nil {
			return nil, err
		}
		for _, item := range items {
			if item.ID == nil {
				pending = append(pending, dir+item.Name+"/")
				continue
			}
			usage.files[dir+item.Name] = item.size()
			usage.total += item.size()
		}
	}
	rows, err := b.listKV(ownerID, appID, "key,size_bytes")
	if err != nil {
		// Without migration 0008 no key can be stored; files must keep working.
		if se, ok := err.(*statusError); !ok || !strings.Contains(se.Body, `"42501"`) {
			return nil, err
		}
	}
	for _, row := range rows {
		usage.kv[row.Key] = row.SizeBytes
		usage.total += row.SizeBytes
	}
	return usage, nil
}

// checkQuota rejects a write that would push the app over its quota. Shrinking
// is always allowed, or a full app could never free space.
func (b *SupabaseBridge) checkQuota(used, replaced, added int64) error {
	if added <= replaced || used-replaced+added <= b.quotaBytes {
		return nil
	}
	return fmt.Errorf("QUOTA_EXCEEDED: Ứng dụng đã dùng hết %d MB dung lượng Cloud", b.quotaBytes/(1024*1024))
}
