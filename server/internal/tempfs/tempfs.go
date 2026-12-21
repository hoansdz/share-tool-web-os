package tempfs

import (
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	DefaultQuotaMB  = 50
	DefaultMaxFiles = 500
	DefaultMaxRead  = 10 * 1024 * 1024
)

var (
	ErrInvalidPath   = errors.New("INVALID_PATH")
	ErrFileNotFound  = errors.New("FILE_NOT_FOUND")
	ErrQuotaExceeded = errors.New("QUOTA_EXCEEDED")
)

// Config controls ephemeral temp storage limits on the server (e.g. Render).
type Config struct {
	RootDir    string
	QuotaBytes int64
	MaxFiles   int
	MaxRead    int64
}

// Entry represents metadata for a file or directory inside a run workspace.
type Entry struct {
	Path      string `json:"path"`
	IsDir     bool   `json:"isDir"`
	Size      int64  `json:"size"`
	UpdatedAt string `json:"updatedAt"`
}

// RunSpace provides sandboxed relative filesystem access for a single execution:
// {TEMP_ROOT}/{ownerId}/{appId}/{taskId}/{runId}/
type RunSpace struct {
	mu       sync.Mutex
	root     string
	quota    int64
	maxFiles int
	maxRead  int64
}

func sanitizeSegment(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "unknown"
	}
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	return b.String()
}

// DefaultRoot resolves SCHEDULER_TEMP_ROOT or falls back to the OS temp directory.
func DefaultRoot() string {
	if raw := strings.TrimSpace(os.Getenv("SCHEDULER_TEMP_ROOT")); raw != "" {
		return raw
	}
	return filepath.Join(os.TempDir(), "webos-scheduler-temp")
}

// NewRunSpace creates an isolated temporary workspace for one task execution run.
func NewRunSpace(cfg Config, ownerID, appID, taskID, runID string) (*RunSpace, error) {
	base := cfg.RootDir
	if base == "" {
		base = DefaultRoot()
	}
	quota := cfg.QuotaBytes
	if quota <= 0 {
		quota = DefaultQuotaMB * 1024 * 1024
	}
	maxFiles := cfg.MaxFiles
	if maxFiles <= 0 {
		maxFiles = DefaultMaxFiles
	}
	maxRead := cfg.MaxRead
	if maxRead <= 0 {
		maxRead = DefaultMaxRead
	}
	runRoot := filepath.Join(
		base,
		sanitizeSegment(ownerID),
		sanitizeSegment(appID),
		sanitizeSegment(taskID),
		sanitizeSegment(runID),
	)
	if err := os.MkdirAll(runRoot, 0o700); err != nil {
		return nil, err
	}
	absRoot, err := filepath.Abs(runRoot)
	if err != nil {
		return nil, err
	}
	return &RunSpace{
		root:     absRoot,
		quota:    quota,
		maxFiles: maxFiles,
		maxRead:  maxRead,
	}, nil
}

// Root returns the absolute path of the run directory (internal server use only).
func (r *RunSpace) Root() string {
	return r.root
}

func (r *RunSpace) resolve(rel string) (string, error) {
	trimmed := strings.TrimSpace(strings.ReplaceAll(rel, "\\", "/"))
	if strings.ContainsRune(trimmed, 0) {
		return "", fmt.Errorf("%w: null byte in path", ErrInvalidPath)
	}
	if strings.HasPrefix(trimmed, "/") || (len(trimmed) >= 2 && trimmed[1] == ':') {
		return "", fmt.Errorf("%w: absolute path not allowed", ErrInvalidPath)
	}
	clean := filepath.Clean(trimmed)
	if clean == "." {
		return r.root, nil
	}
	if clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("%w: path traversal not allowed", ErrInvalidPath)
	}
	target := filepath.Join(r.root, clean)
	absTarget, err := filepath.Abs(target)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrInvalidPath, err)
	}
	if absTarget != r.root && !strings.HasPrefix(absTarget, r.root+string(filepath.Separator)) {
		return "", fmt.Errorf("%w: path escapes run sandbox", ErrInvalidPath)
	}

	// Symlink escape protection on existing ancestors
	cur := absTarget
	for {
		info, statErr := os.Lstat(cur)
		if statErr == nil {
			if info.Mode()&os.ModeSymlink != 0 {
				return "", fmt.Errorf("%w: symlinks are not allowed", ErrInvalidPath)
			}
			resolved, evalErr := filepath.EvalSymlinks(cur)
			if evalErr == nil {
				resolvedRoot, _ := filepath.EvalSymlinks(r.root)
				if resolvedRoot == "" {
					resolvedRoot = r.root
				}
				if resolved != resolvedRoot && !strings.HasPrefix(resolved, resolvedRoot+string(filepath.Separator)) {
					return "", fmt.Errorf("%w: symlink escapes run sandbox", ErrInvalidPath)
				}
			}
			break
		}
		parent := filepath.Dir(cur)
		if parent == cur || !strings.HasPrefix(cur, r.root) {
			break
		}
		cur = parent
	}
	return absTarget, nil
}

func (r *RunSpace) usageLocked() (bytes int64, files int, err error) {
	err = filepath.Walk(r.root, func(path string, info os.FileInfo, walkErr error) error {
		if walkErr != nil {
			if os.IsNotExist(walkErr) {
				return nil
			}
			return walkErr
		}
		if path == r.root {
			return nil
		}
		if !info.IsDir() {
			files++
			bytes += info.Size()
		}
		return nil
	})
	return bytes, files, err
}

func (r *RunSpace) checkWriteQuotaLocked(target string, deltaBytes int64) error {
	used, count, err := r.usageLocked()
	if err != nil {
		return err
	}
	_, statErr := os.Stat(target)
	if os.IsNotExist(statErr) && count+1 > r.maxFiles {
		return fmt.Errorf("%w: exceeded max files (%d)", ErrQuotaExceeded, r.maxFiles)
	}
	if used+deltaBytes > r.quota {
		return fmt.Errorf("%w: temp quota exceeded (%d bytes)", ErrQuotaExceeded, r.quota)
	}
	return nil
}

func (r *RunSpace) WriteBytes(rel string, data []byte) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	target, err := r.resolve(rel)
	if err != nil {
		return err
	}
	var existing int64
	if info, statErr := os.Stat(target); statErr == nil && !info.IsDir() {
		existing = info.Size()
	}
	if err := r.checkWriteQuotaLocked(target, int64(len(data))-existing); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		return err
	}
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, target); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func (r *RunSpace) WriteText(rel, content string) error {
	return r.WriteBytes(rel, []byte(content))
}

func (r *RunSpace) WriteBase64(rel, encoded string) error {
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return fmt.Errorf("%w: invalid base64 content", ErrInvalidPath)
	}
	return r.WriteBytes(rel, data)
}

func (r *RunSpace) AppendText(rel, content string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	target, err := r.resolve(rel)
	if err != nil {
		return err
	}
	if err := r.checkWriteQuotaLocked(target, int64(len(content))); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(target, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.WriteString(content)
	return err
}

func (r *RunSpace) ReadBytes(rel string) ([]byte, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	target, err := r.resolve(rel)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(target)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, ErrFileNotFound
		}
		return nil, err
	}
	if info.Size() > r.maxRead {
		return nil, fmt.Errorf("%w: file exceeds read buffer limit (%d bytes)", ErrQuotaExceeded, r.maxRead)
	}
	return os.ReadFile(target)
}

func (r *RunSpace) ReadText(rel string) (string, error) {
	data, err := r.ReadBytes(rel)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func (r *RunSpace) ReadBase64(rel string) (string, error) {
	data, err := r.ReadBytes(rel)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(data), nil
}

func (r *RunSpace) Exists(rel string) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	target, err := r.resolve(rel)
	if err != nil {
		return false, err
	}
	_, statErr := os.Stat(target)
	if statErr == nil {
		return true, nil
	}
	if os.IsNotExist(statErr) {
		return false, nil
	}
	return false, statErr
}

func (r *RunSpace) Delete(rel string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	target, err := r.resolve(rel)
	if err != nil {
		return err
	}
	if target == r.root {
		return fmt.Errorf("%w: cannot delete run root directly, use clear()", ErrInvalidPath)
	}
	return os.RemoveAll(target)
}

func (r *RunSpace) Mkdir(rel string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	target, err := r.resolve(rel)
	if err != nil {
		return err
	}
	return os.MkdirAll(target, 0o700)
}

func (r *RunSpace) Size(rel string) (int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	target, err := r.resolve(rel)
	if err != nil {
		return 0, err
	}
	info, err := os.Stat(target)
	if err != nil {
		if os.IsNotExist(err) {
			return 0, ErrFileNotFound
		}
		return 0, err
	}
	return info.Size(), nil
}

func (r *RunSpace) List(rel string) ([]Entry, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	target, err := r.resolve(rel)
	if err != nil {
		return nil, err
	}
	items, err := os.ReadDir(target)
	if err != nil {
		if os.IsNotExist(err) {
			return []Entry{}, nil
		}
		return nil, err
	}
	out := make([]Entry, 0, len(items))
	for _, it := range items {
		info, err := it.Info()
		if err != nil {
			continue
		}
		full := filepath.Join(target, it.Name())
		relPath, _ := filepath.Rel(r.root, full)
		out = append(out, Entry{
			Path:      filepath.ToSlash(relPath),
			IsDir:     it.IsDir(),
			Size:      info.Size(),
			UpdatedAt: info.ModTime().UTC().Format(time.RFC3339),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, nil
}

func (r *RunSpace) Copy(srcRel, dstRel string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	src, err := r.resolve(srcRel)
	if err != nil {
		return err
	}
	dst, err := r.resolve(dstRel)
	if err != nil {
		return err
	}
	info, err := os.Stat(src)
	if err != nil {
		if os.IsNotExist(err) {
			return ErrFileNotFound
		}
		return err
	}
	var existing int64
	if dInfo, dErr := os.Stat(dst); dErr == nil && !dInfo.IsDir() {
		existing = dInfo.Size()
	}
	if err := r.checkWriteQuotaLocked(dst, info.Size()-existing); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".tmp"
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dst)
}

func (r *RunSpace) Move(srcRel, dstRel string) error {
	if err := r.Copy(srcRel, dstRel); err != nil {
		return err
	}
	return r.Delete(srcRel)
}

func (r *RunSpace) Clear() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := os.RemoveAll(r.root); err != nil {
		return err
	}
	return os.MkdirAll(r.root, 0o700)
}

// Destroy removes the entire run directory (called on completion, failure, timeout, cancel).
func (r *RunSpace) Destroy() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return os.RemoveAll(r.root)
}

func (r *RunSpace) GetUsage() int64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	used, _, _ := r.usageLocked()
	return used
}

func (r *RunSpace) GetQuota() int64 {
	return r.quota
}

// TotalUsageBytes sums all bytes currently stored under rootDir for monitoring.
func TotalUsageBytes(rootDir string) int64 {
	if rootDir == "" {
		rootDir = DefaultRoot()
	}
	var total int64
	_ = filepath.Walk(rootDir, func(_ string, info os.FileInfo, err error) error {
		if err == nil && info != nil && !info.IsDir() {
			total += info.Size()
		}
		return nil
	})
	return total
}

// CleanupStale removes orphaned run directories older than maxAge.
func CleanupStale(rootDir string, maxAge time.Duration) int {
	if rootDir == "" {
		rootDir = DefaultRoot()
	}
	cutoff := time.Now().Add(-maxAge)
	removed := 0
	// Walk owner/app/task/run (depth 4)
	owners, err := os.ReadDir(rootDir)
	if err != nil {
		return 0
	}
	for _, o := range owners {
		if !o.IsDir() {
			continue
		}
		apps, _ := os.ReadDir(filepath.Join(rootDir, o.Name()))
		for _, a := range apps {
			if !a.IsDir() {
				continue
			}
			tasks, _ := os.ReadDir(filepath.Join(rootDir, o.Name(), a.Name()))
			for _, t := range tasks {
				if !t.IsDir() {
					continue
				}
				runs, _ := os.ReadDir(filepath.Join(rootDir, o.Name(), a.Name(), t.Name()))
				for _, r := range runs {
					if !r.IsDir() {
						continue
					}
					info, infoErr := r.Info()
					if infoErr != nil {
						continue
					}
					if info.ModTime().Before(cutoff) {
						full := filepath.Join(rootDir, o.Name(), a.Name(), t.Name(), r.Name())
						if os.RemoveAll(full) == nil {
							removed++
						}
					}
				}
			}
		}
	}
	return removed
}
