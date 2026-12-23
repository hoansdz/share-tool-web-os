package cloud

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

type memoryFile struct {
	data      []byte
	updatedAt string
}

// MemoryBridge is an OsCloud that starts empty and disappears with the process that made it.
// Trial runs use it so a schedule can read and write without touching real data.
type MemoryBridge struct {
	mu    sync.Mutex
	files map[string]memoryFile
	kv    map[string]string
}

func NewMemoryBridge() *MemoryBridge {
	return &MemoryBridge{files: map[string]memoryFile{}, kv: map[string]string{}}
}

func memoryPrefix(ownerID, projectID string) (string, error) {
	appID, err := normalizeAppID(projectID)
	if err != nil {
		return "", err
	}
	return ownerID + "/" + appID + "/", nil
}

func memoryPath(ownerID, projectID, path string) (string, error) {
	prefix, err := memoryPrefix(ownerID, projectID)
	if err != nil {
		return "", err
	}
	rel, err := normalizeRelativePath(path, false)
	if err != nil {
		return "", err
	}
	return prefix + rel, nil
}

func memoryKey(ownerID, projectID, key string) (string, error) {
	prefix, err := memoryPrefix(ownerID, projectID)
	if err != nil {
		return "", err
	}
	clean := strings.TrimSpace(key)
	if clean == "" || len(clean) > 256 {
		return "", errors.New("INVALID_PATH: key không hợp lệ")
	}
	return prefix + clean, nil
}

// put stores data at a full path. The caller holds the lock.
func (b *MemoryBridge) put(full, prefix string, data []byte) error {
	if len(data) > DefaultMaxFileMB*1024*1024 {
		return fmt.Errorf("QUOTA_EXCEEDED: tệp vượt quá giới hạn %d MB", DefaultMaxFileMB)
	}
	if b.usage(prefix)-int64(len(b.files[full].data))+int64(len(data)) > DefaultQuotaMB*1024*1024 {
		return fmt.Errorf("QUOTA_EXCEEDED: vượt quá dung lượng %d MB", DefaultQuotaMB)
	}
	b.files[full] = memoryFile{data: data, updatedAt: time.Now().UTC().Format(time.RFC3339)}
	return nil
}

func (b *MemoryBridge) usage(prefix string) int64 {
	var total int64
	for path, f := range b.files {
		if strings.HasPrefix(path, prefix) {
			total += int64(len(f.data))
		}
	}
	for key, value := range b.kv {
		if strings.HasPrefix(key, prefix) {
			total += int64(len(key) - len(prefix) + len(value))
		}
	}
	return total
}

func (b *MemoryBridge) write(ownerID, projectID, path string, data []byte) error {
	full, err := memoryPath(ownerID, projectID, path)
	if err != nil {
		return err
	}
	prefix, _ := memoryPrefix(ownerID, projectID)
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.put(full, prefix, data)
}

func (b *MemoryBridge) read(ownerID, projectID, path string) ([]byte, error) {
	full, err := memoryPath(ownerID, projectID, path)
	if err != nil {
		return nil, err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	f, ok := b.files[full]
	if !ok {
		return nil, errors.New("FILE_NOT_FOUND: không tìm thấy tệp trên Cloud")
	}
	return f.data, nil
}

func (b *MemoryBridge) WriteText(ownerID, projectID, path, content string) error {
	return b.write(ownerID, projectID, path, []byte(content))
}

func (b *MemoryBridge) ReadText(ownerID, projectID, path string) (string, error) {
	data, err := b.read(ownerID, projectID, path)
	return string(data), err
}

func (b *MemoryBridge) WriteBase64(ownerID, projectID, path, encoded string) error {
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return errors.New("INVALID_PATH: nội dung base64 không hợp lệ")
	}
	return b.write(ownerID, projectID, path, data)
}

func (b *MemoryBridge) ReadBase64(ownerID, projectID, path string) (string, error) {
	data, err := b.read(ownerID, projectID, path)
	return base64.StdEncoding.EncodeToString(data), err
}

func (b *MemoryBridge) Exists(ownerID, projectID, path string) (bool, error) {
	full, err := memoryPath(ownerID, projectID, path)
	if err != nil {
		return false, err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	_, ok := b.files[full]
	return ok, nil
}

func (b *MemoryBridge) Size(ownerID, projectID, path string) (int64, error) {
	data, err := b.read(ownerID, projectID, path)
	return int64(len(data)), err
}

func (b *MemoryBridge) Delete(ownerID, projectID, path string) error {
	full, err := memoryPath(ownerID, projectID, path)
	if err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.files, full)
	return nil
}

func (b *MemoryBridge) List(ownerID, projectID, path string) (string, error) {
	prefix, err := memoryPrefix(ownerID, projectID)
	if err != nil {
		return "", err
	}
	relDir, err := normalizeRelativePath(path, true)
	if err != nil {
		return "", err
	}
	if relDir != "" {
		relDir += "/"
	}
	type listEntry struct {
		Name      string `json:"name"`
		Path      string `json:"path"`
		IsDir     bool   `json:"isDir"`
		Size      int64  `json:"size"`
		UpdatedAt string `json:"updatedAt"`
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	entries := map[string]listEntry{}
	for full, f := range b.files {
		rest, ok := strings.CutPrefix(full, prefix+relDir)
		if !ok {
			continue
		}
		name, _, isDir := strings.Cut(rest, "/")
		entry := listEntry{Name: name, Path: relDir + name, IsDir: isDir}
		if !isDir {
			entry.Size = int64(len(f.data))
			entry.UpdatedAt = f.updatedAt
		}
		entries[name] = entry
	}
	out := make([]listEntry, 0, len(entries))
	for _, entry := range entries {
		out = append(out, entry)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	raw, err := json.Marshal(out)
	return string(raw), err
}

func (b *MemoryBridge) Copy(ownerID, projectID, source, destination string) error {
	data, err := b.read(ownerID, projectID, source)
	if err != nil {
		return err
	}
	return b.write(ownerID, projectID, destination, data)
}

func (b *MemoryBridge) Move(ownerID, projectID, source, destination string) error {
	src, err := memoryPath(ownerID, projectID, source)
	if err != nil {
		return err
	}
	dst, err := memoryPath(ownerID, projectID, destination)
	if err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	f, ok := b.files[src]
	if !ok {
		return errors.New("FILE_NOT_FOUND: không tìm thấy tệp trên Cloud")
	}
	delete(b.files, src)
	b.files[dst] = f
	return nil
}

func (b *MemoryBridge) GetUsage(ownerID, projectID string) (int64, error) {
	prefix, err := memoryPrefix(ownerID, projectID)
	if err != nil {
		return 0, err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.usage(prefix), nil
}

func (b *MemoryBridge) GetQuota(_, _ string) (int64, error) {
	return DefaultQuotaMB * 1024 * 1024, nil
}

func (b *MemoryBridge) SetKV(ownerID, projectID, key, value, _ string) error {
	full, err := memoryKey(ownerID, projectID, key)
	if err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.kv[full] = value
	return nil
}

func (b *MemoryBridge) GetKV(ownerID, projectID, key string) (string, bool, error) {
	full, err := memoryKey(ownerID, projectID, key)
	if err != nil {
		return "", false, err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	value, ok := b.kv[full]
	return value, ok, nil
}

func (b *MemoryBridge) HasKV(ownerID, projectID, key string) (bool, error) {
	_, ok, err := b.GetKV(ownerID, projectID, key)
	return ok, err
}

func (b *MemoryBridge) RemoveKV(ownerID, projectID, key string) error {
	full, err := memoryKey(ownerID, projectID, key)
	if err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.kv, full)
	return nil
}

func (b *MemoryBridge) KeysKV(ownerID, projectID string) (string, error) {
	prefix, err := memoryPrefix(ownerID, projectID)
	if err != nil {
		return "", err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	keys := []string{}
	for full := range b.kv {
		if key, ok := strings.CutPrefix(full, prefix); ok {
			keys = append(keys, key)
		}
	}
	sort.Strings(keys)
	raw, err := json.Marshal(keys)
	return string(raw), err
}
