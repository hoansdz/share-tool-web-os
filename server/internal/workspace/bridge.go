package workspace

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

var (
	ErrPathEscape = errors.New("path escapes user workspace root")
	ErrIgnored    = errors.New("path is excluded from VFS synchronization")
)

// DefaultRoots maps WebOS VFS root directories to Linux paths inside /home/webos.
var DefaultRoots = []string{
	"Apps",
	"Desktop",
	"Documents",
	"Downloads",
	"Pictures",
	"Music",
	"Videos",
}

// ExcludedDirs are runtime-only directories that should not be mass-synced with the browser VFS.
var ExcludedDirs = map[string]struct{}{
	".cache":       {},
	".config":      {},
	".local":       {},
	"node_modules": {},
	".venv":        {},
}

// SyncEntry represents a single versioned file snapshot exchanged between Linux workspace and WebOS VFS.
type SyncEntry struct {
	Path    string `json:"path"`    // relative POSIX path, e.g. "Documents/hello.txt"
	Hash    string `json:"hash"`    // SHA-256 hex digest
	Size    int64  `json:"size"`
	ModTime int64  `json:"modTime"` // Unix ms
	Deleted bool   `json:"deleted,omitempty"`
}

// IsExcluded checks whether a relative workspace path belongs to a runtime-only directory.
func IsExcluded(relPath string) bool {
	clean := filepath.ToSlash(strings.TrimPrefix(relPath, "/"))
	for _, seg := range strings.Split(clean, "/") {
		if _, ok := ExcludedDirs[seg]; ok {
			return true
		}
	}
	return false
}

// ResolveSafe joins relPath onto workspaceRoot and blocks traversal or symlink escapes.
func ResolveSafe(workspaceRoot, relPath string) (string, error) {
	root := filepath.Clean(workspaceRoot)
	rel := filepath.FromSlash(strings.TrimPrefix(relPath, "/"))
	full := filepath.Clean(filepath.Join(root, rel))
	if full != root && !strings.HasPrefix(full, root+string(os.PathSeparator)) {
		return "", ErrPathEscape
	}
	return full, nil
}

// HashFile returns the SHA-256 digest and size of a file.
func HashFile(absPath string) (string, int64, int64, error) {
	info, err := os.Stat(absPath)
	if err != nil {
		return "", 0, 0, err
	}
	data, err := os.ReadFile(absPath)
	if err != nil {
		return "", 0, 0, err
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:]), info.Size(), info.ModTime().UnixMilli(), nil
}

// Scan returns versioned SyncEntry records for all non-excluded files under workspaceRoot.
func Scan(workspaceRoot string) ([]SyncEntry, error) {
	root := filepath.Clean(workspaceRoot)
	var entries []SyncEntry
	err := filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		rel, rErr := filepath.Rel(root, path)
		if rErr != nil || rel == "." {
			return nil
		}
		relSlash := filepath.ToSlash(rel)
		if d.IsDir() {
			if IsExcluded(relSlash) {
				return filepath.SkipDir
			}
			return nil
		}
		if IsExcluded(relSlash) {
			return nil
		}
		// Reject symlinks escaping workspace
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		hash, size, modMs, hErr := HashFile(path)
		if hErr != nil {
			return nil
		}
		entries = append(entries, SyncEntry{
			Path:    relSlash,
			Hash:    hash,
			Size:    size,
			ModTime: modMs,
		})
		return nil
	})
	return entries, err
}

// WriteAtomic writes content via a temp file + rename to avoid partial reads by App Studio/Explorer.
func WriteAtomic(workspaceRoot, relPath string, content []byte) error {
	if IsExcluded(relPath) {
		return ErrIgnored
	}
	full, err := ResolveSafe(workspaceRoot, relPath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return err
	}
	tmp := full + ".webos-tmp"
	if err := os.WriteFile(tmp, content, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, full)
}
