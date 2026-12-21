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
	".git":         {},
	".next":        {},
	"__pycache__":  {},
	".ssh":         {},
	".agy":         {},
}

// ExcludedFileNames are credential or secret files excluded from sync by default.
var ExcludedFileNames = map[string]struct{}{
	".env":       {},
	".env.local": {},
	"id_rsa":     {},
	"id_ed25519": {},
}

// SyncEntry represents a single versioned file snapshot exchanged between Linux workspace and WebOS VFS.
type SyncEntry struct {
	Path    string `json:"path"`    // relative POSIX path, e.g. "Documents/hello.txt"
	Hash    string `json:"hash"`    // SHA-256 hex digest
	Size    int64  `json:"size"`
	ModTime int64  `json:"modTime"` // Unix ms
	Deleted bool   `json:"deleted,omitempty"`
}

// IsExcluded checks whether a relative workspace path belongs to an excluded runtime directory or secret file.
func IsExcluded(relPath string) bool {
	clean := filepath.ToSlash(strings.TrimPrefix(relPath, "/"))
	segs := strings.Split(clean, "/")
	for _, seg := range segs {
		if _, ok := ExcludedDirs[seg]; ok {
			return true
		}
	}
	if len(segs) > 0 {
		name := strings.ToLower(segs[len(segs)-1])
		if name == ".env.example" {
			return false
		}
		if _, ok := ExcludedFileNames[name]; ok {
			return true
		}
		if strings.HasPrefix(name, ".env.") && !strings.HasSuffix(name, ".example") {
			return true
		}
		if strings.HasSuffix(name, ".pem") || strings.HasSuffix(name, ".key") {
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
	// Resolve symlinks on root and the deepest existing ancestor of full.
	realRoot, rErr := filepath.EvalSymlinks(root)
	if rErr == nil {
		probe := full
		for {
			resolved, pErr := filepath.EvalSymlinks(probe)
			if pErr == nil {
				if resolved != realRoot && !strings.HasPrefix(resolved, realRoot+string(os.PathSeparator)) {
					return "", ErrPathEscape
				}
				break
			}
			parent := filepath.Dir(probe)
			if parent == probe {
				break
			}
			probe = parent
		}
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
	return ScanScoped(workspaceRoot, "")
}

// ScanScoped returns versioned SyncEntry records limited to scopeRel under workspaceRoot.
// Returned paths remain relative to workspaceRoot (POSIX format).
func ScanScoped(workspaceRoot, scopeRel string) ([]SyncEntry, error) {
	root := filepath.Clean(workspaceRoot)
	walkRoot := root
	if strings.TrimSpace(scopeRel) != "" {
		if IsExcluded(scopeRel) {
			return nil, ErrIgnored
		}
		resolved, err := ResolveSafe(root, scopeRel)
		if err != nil {
			return nil, err
		}
		walkRoot = resolved
	}
	if _, err := os.Stat(walkRoot); os.IsNotExist(err) {
		return []SyncEntry{}, nil
	}
	var entries []SyncEntry
	err := filepath.WalkDir(walkRoot, func(path string, d os.DirEntry, err error) error {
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

// MkdirSafe creates a directory inside workspaceRoot if allowed.
func MkdirSafe(workspaceRoot, relPath string) error {
	if IsExcluded(relPath) {
		return ErrIgnored
	}
	full, err := ResolveSafe(workspaceRoot, relPath)
	if err != nil {
		return err
	}
	return os.MkdirAll(full, 0o755)
}

// RenameSafe moves or renames a file or directory within workspaceRoot.
func RenameSafe(workspaceRoot, oldRel, newRel string) error {
	if IsExcluded(oldRel) || IsExcluded(newRel) {
		return ErrIgnored
	}
	oldFull, err := ResolveSafe(workspaceRoot, oldRel)
	if err != nil {
		return err
	}
	newFull, err := ResolveSafe(workspaceRoot, newRel)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(newFull), 0o755); err != nil {
		return err
	}
	return os.Rename(oldFull, newFull)
}

// WriteAtomic writes content via a unique temp file + rename to avoid partial reads or races.
func WriteAtomic(workspaceRoot, relPath string, content []byte) error {
	if IsExcluded(relPath) {
		return ErrIgnored
	}
	full, err := ResolveSafe(workspaceRoot, relPath)
	if err != nil {
		return err
	}
	dir := filepath.Dir(full)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmpFile, err := os.CreateTemp(dir, ".webos-tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmpFile.Name()
	if _, err := tmpFile.Write(content); err != nil {
		_ = tmpFile.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmpFile.Chmod(0o644); err != nil {
		_ = tmpFile.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmpFile.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, full); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}
